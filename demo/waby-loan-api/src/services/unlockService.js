const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const { ApiError } = require('../middleware/errorHandler');

// ---------------------------------------------------------------------------
// Unlock tokens
// ---------------------------------------------------------------------------
// A DIFFERENT secret from the admin JWT secret, on purpose. If applicant unlock
// tokens were signed with the same key as admin session tokens, requireAuth
// would accept an applicant's token as a valid login on any route guarded by
// requireAuth alone (without requireRole) -- a privilege-confusion bug. Separate
// secret + a `typ: 'unlock'` claim that verifyUnlockToken() insists on means
// neither kind of token can ever be used in place of the other.
//
// If UNLOCK_TOKEN_SECRET isn't configured, a random per-process secret is used:
// the gate still works, but every unlock token is invalidated on server restart
// (applicants simply re-unlock). Failing closed like this beats falling back to
// a guessable default.
let UNLOCK_SECRET = process.env.UNLOCK_TOKEN_SECRET;
if (!UNLOCK_SECRET) {
  UNLOCK_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[unlock] UNLOCK_TOKEN_SECRET is not set -- using a random per-process secret. Unlock tokens will not survive a server restart. Set UNLOCK_TOKEN_SECRET in your environment.');
}
const TOKEN_TTL = '24h';

function signUnlockToken(leadId) {
  return jwt.sign({ typ: 'unlock', leadId }, UNLOCK_SECRET, { expiresIn: TOKEN_TTL, algorithm: 'HS256' });
}

/** Returns { leadId } for a valid, unexpired unlock token, otherwise null.
 * Algorithms are pinned to HS256 so a token can't be forged by switching the
 * header's `alg` -- the classic JWT algorithm-confusion attack. */
function verifyUnlockToken(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const payload = jwt.verify(token, UNLOCK_SECRET, { algorithms: ['HS256'] });
    if (payload.typ !== 'unlock' || !Number.isInteger(payload.leadId)) return null;
    return { leadId: payload.leadId };
  } catch (err) {
    return null; // expired, malformed, wrong signature -- all the same to the caller: not unlocked
  }
}

// ---------------------------------------------------------------------------
// Phone normalization -- Sri Lankan numbers only, for now
// ---------------------------------------------------------------------------
/** Normalizes to +94XXXXXXXXX so the same person typing "077 123 4567",
 * "0771234567", or "+94771234567" resolves to ONE lead rather than three.
 * Returns null for anything that isn't a Sri Lankan number shape. Restricting to
 * +94 is a deliberate v1 simplification (this is a Sri Lankan lending product,
 * and a future SMS provider would need per-country handling anyway) -- but it
 * does mean an applicant with an overseas number is told to use Google sign-in
 * rather than being accepted unverified. */
function normalizePhone(raw) {
  if (!raw) return null;
  let s = String(raw).trim().replace(/[\s\-().]/g, '');
  s = s.startsWith('+') ? '+' + s.slice(1).replace(/\D/g, '') : s.replace(/\D/g, '');
  if (/^\+94\d{9}$/.test(s)) return s;
  if (/^94\d{9}$/.test(s)) return '+' + s;
  if (/^0\d{9}$/.test(s)) return '+94' + s.slice(1);
  if (/^\d{9}$/.test(s)) return '+94' + s;
  return null;
}

// ---------------------------------------------------------------------------
// OTP -- demo only. No real SMS provider is wired up.
// ---------------------------------------------------------------------------
// The accepted demo code lives HERE, server-side, never in the frontend --
// the browser shouldn't need to know it. Real verification (send an SMS, store
// a hashed code with a short expiry and an attempt cap) slots in behind
// sendOtp()/verifyOtp() without touching any caller.
const DEMO_OTP_CODE = '1234';

function demoOtpEnabled() {
  return process.env.DEMO_OTP_ENABLED === 'true';
}
if (demoOtpEnabled() && process.env.NODE_ENV === 'production') {
  console.warn('[unlock] WARNING: DEMO_OTP_ENABLED is true while NODE_ENV=production. Anyone can unlock offers with a fixed code and phone numbers are NOT verified. Disable this before real use.');
}

/** Demo mode "sends" nothing -- it just reports success so the UI can proceed.
 * Without a real provider and without demo mode, phone verification is simply
 * unavailable (fail closed), and the applicant is steered to Google sign-in. */
function sendOtp(phone) {
  if (!demoOtpEnabled()) {
    throw new ApiError(503, 'Phone verification is not available right now. Please sign in with Google instead.');
  }
  // The hint text (which names the demo code) is sent FROM the server, so the
  // frontend never has the code embedded in its own source.
  return { sent: true, demo: true, hint: `Demo mode: no SMS is sent. Enter code ${DEMO_OTP_CODE}.` };
}

function verifyOtp(phone, code) {
  if (!demoOtpEnabled()) return false;
  return String(code || '').trim() === DEMO_OTP_CODE;
}

// ---------------------------------------------------------------------------
// Google sign-in -- the ID token is verified SERVER-SIDE
// ---------------------------------------------------------------------------
// The frontend only ever forwards the opaque credential Google's script handed
// it. Name and email are read from the VERIFIED token payload here -- never
// trusted from the request body, which a client can set to anything.
let googleVerifierOverride = null; // injectable so tests don't call Google

function googleClientId() {
  return process.env.GOOGLE_CLIENT_ID || null;
}

async function verifyGoogleCredential(credential) {
  const clientId = googleClientId();
  if (!clientId) throw new ApiError(503, 'Google sign-in is not configured on this server.');
  if (!credential || typeof credential !== 'string') throw new ApiError(400, 'Missing Google credential.');

  let payload;
  try {
    if (googleVerifierOverride) {
      payload = await googleVerifierOverride(credential, clientId);
    } else {
      const client = new OAuth2Client(clientId);
      const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
      payload = ticket.getPayload();
    }
  } catch (err) {
    throw new ApiError(401, 'Could not verify your Google sign-in. Please try again.');
  }
  if (!payload || !payload.email || !payload.email_verified) {
    throw new ApiError(400, 'Your Google account does not have a verified email address.');
  }
  return {
    email: String(payload.email).toLowerCase(),
    fullName: (payload.name || String(payload.email).split('@')[0]).trim(),
  };
}

// ---------------------------------------------------------------------------
// Consent
// ---------------------------------------------------------------------------
// The wording the applicant agreed to is versioned so a later edit to the
// consent text doesn't make earlier consents ambiguous. The frontend sends the
// version it actually displayed; anything unrecognized (a stale cached page
// showing old wording) is rejected rather than silently recorded as current.
// v1 covered CONTACT details only. v2 added the loan profile INCLUDING declared net monthly
// income and the requested amount/term. v3 narrows that to contact details plus loan type,
// sector and occupation: income and amount/term are no longer stored, so wording that tells
// the applicant they are would now be inaccurate. Only the current version is accepted for
// NEW unlocks; a stale cached page still sending 'v2' gets the "wording has been updated,
// please reload" error. Existing v1/v2 rows keep their recorded version, which is exactly
// what ConsentTextVersion is for.
const CONSENT_TEXT_VERSIONS = ['v3'];
const CURRENT_CONSENT_VERSION = 'v3';

// Consent is OPTIONAL at the API (see readOptionalConsent in leadController.js): the current page
// shows no consent checkbox, so an unlock normally carries none and NO consent is recorded. The
// versions above still matter for a client that DOES collect consent (an older cached page still
// showing the checkbox): what it sends is validated and recorded exactly as before.
//
// `consentRequired: false` is how a NEWER page recognises a server that no longer demands it. An
// older server doesn't send the field, and the page treats its absence as "this server still
// requires consent": it pauses verification with an explanation instead of letting every submit
// fail with "Please tick the consent box" for a checkbox that no longer exists.
function getUnlockConfig() {
  return {
    demoOtpEnabled: demoOtpEnabled(),
    googleClientId: googleClientId(),
    consentRequired: false,
    consentTextVersion: CURRENT_CONSENT_VERSION,   // kept for older pages that still compare it
  };
}

module.exports = {
  signUnlockToken, verifyUnlockToken,
  normalizePhone,
  sendOtp, verifyOtp, demoOtpEnabled,
  verifyGoogleCredential,
  CONSENT_TEXT_VERSIONS, CURRENT_CONSENT_VERSION, getUnlockConfig,
  _setGoogleVerifierForTests: (fn) => { googleVerifierOverride = fn; },
};
