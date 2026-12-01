const express = require('express');
const rateLimit = require('express-rate-limit');
const controller = require('../controllers/leadController');
const unlockService = require('../services/unlockService');
const emailService = require('../services/emailService');
const { requireAuth, requireRole } = require('../middleware/auth');
const { requireUnlockToken } = require('../middleware/unlockGate');

const router = express.Router();

// express-rate-limit v8 requires IPv6 addresses be bucketed via ipKeyGenerator
// when a custom keyGenerator falls back to req.ip. Older versions don't export it.
const ipKey = (req) => (rateLimit.ipKeyGenerator ? rateLimit.ipKeyGenerator(req.ip) : req.ip);
const WINDOW = 15 * 60 * 1000;

// Three limiters, because the three threats are different:
//
// 1. A broad per-IP cap on every public unlock endpoint. Deliberately generous --
//    mobile carriers commonly put many subscribers behind one shared IP, so a
//    tight per-IP limit would lock out legitimate applicants. It's a flood guard,
//    not the brute-force defense.
const unlockIpLimiter = rateLimit({
  windowMs: WINDOW, limit: 30, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many attempts from this device. Please try again later.' },
});

// 2. Per-PHONE caps -- this is what actually stops someone walking through the
//    code space for a number, regardless of how many IPs they rotate through.
//    Keyed on the normalized number (so "077..." and "+9477..." share a bucket).
//    Verify counts FAILURES only (skipSuccessfulRequests): a legitimate applicant
//    who gets it right is never penalized, but five wrong guesses lock the number out.
const phoneKey = (req) => {
  const p = unlockService.normalizePhone(req.body && req.body.phone);
  return p ? `phone:${p}` : `ip:${ipKey(req)}`;
};
const otpSendLimiter = rateLimit({
  windowMs: WINDOW, limit: 3, keyGenerator: phoneKey, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many codes requested for this number. Please try again later.' },
});
const otpVerifyLimiter = rateLimit({
  windowMs: WINDOW, limit: 5, keyGenerator: phoneKey, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  // Count ONLY wrong-code attempts (the controller answers those with 401). The
  // library's default treats every status >= 400 as a failure, which would also
  // burn this budget on plain form mistakes -- a forgotten consent tick or a
  // mistyped email returns 400 -- and lock an applicant out of their own number
  // without them ever having guessed a code. Field validation runs BEFORE the
  // code check in otpVerify(), so a 400 never tests a code and costs an attacker
  // nothing; only a request that actually reaches the code comparison and fails
  // spends an attempt.
  requestWasSuccessful: (req, res) => res.statusCode !== 401,
  message: { error: 'Too many incorrect attempts for this number. Please try again later.' },
});

// 3. Per-LEAD cap on report emails. Runs after requireUnlockToken, so req.lead is
//    set from the verified token, never from the request body.
const emailLimiter = rateLimit({
  // Verified applicants are keyed by lead; anonymous callers (offer gating OFF) have no lead, so they are keyed by IP.
  windowMs: 60 * 60 * 1000, limit: 3, keyGenerator: (req) => (req.lead ? `lead:${req.lead.leadId}` : `ip:${ipKey(req)}`),
  // The cap exists to stop abuse of REAL delivery (the applicant can now choose the
  // recipient address). Simulation sends nothing, so there's nothing to abuse, and
  // a demo that errors after three clicks just looks broken.
  skip: () => emailService.deliveryMode() === 'simulated',
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Report email limit reached. Please try again later, or use Download.' },
});

// 4. Anonymous mode only: the same email route is open to anyone, which makes it a potential mail relay (any
//    address can be typed in). Besides the per-IP cap above, each RECIPIENT may receive only 2 reports a day, so
//    the route cannot be used to flood one person's inbox from many IPs. Verified applicants skip this limiter.
const anonymousRecipientLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, limit: 2,
  keyGenerator: (req) => `to:${String((req.body && req.body.email) || '').trim().toLowerCase().slice(0, 200) || ipKey(req)}`,
  skip: (req) => !req.anonymous || emailService.deliveryMode() === 'simulated',
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'This address has already received the maximum number of reports today.' },
});

// --- Public: unlock flow ---------------------------------------------------
router.get('/unlock/config', controller.unlockConfig);
router.post('/unlock/otp/send', unlockIpLimiter, otpSendLimiter, controller.otpSend);
router.post('/unlock/otp/verify', unlockIpLimiter, otpVerifyLimiter, controller.otpVerify);
router.post('/unlock/google', unlockIpLimiter, controller.googleUnlock);

// --- Applicant actions: need a valid unlock token (or, while offer gating is OFF, anonymous access) ----
router.post('/me/offer', requireUnlockToken, controller.setOffer);
router.post('/me/consultant-request', requireUnlockToken, controller.consultantRequest);
router.post('/me/email-report', requireUnlockToken, emailLimiter, anonymousRecipientLimiter, controller.emailReport);
router.post('/me/report-download', requireUnlockToken, controller.reportDownload);

// --- Admin -----------------------------------------------------------------
// The old public POST /api/leads is intentionally gone: every lead now comes
// through a verified unlock, so there's no longer an unverified way to create one.
router.get('/', requireAuth, requireRole('admin', 'editor'), controller.list);
router.get('/statuses', requireAuth, requireRole('admin', 'editor'), controller.statuses);
router.put('/:id/status', requireAuth, requireRole('admin', 'editor'), controller.updateStatus);

module.exports = router;
