const leadRepository = require('../repositories/leadRepository');
const auditRepository = require('../repositories/auditRepository');
const masterDataRepository = require('../repositories/masterDataRepository');
const unlockService = require('../services/unlockService');
const emailService = require('../services/emailService');
const featureFlags = require('../services/featureFlags');
const { ApiError } = require('../middleware/errorHandler');

// A deliberately conservative whitelist, not the usual "anything@anything.x". The
// old pattern accepted `<img/src=x/onerror=...>@a.bc` and `a@b.com,c@d.com`: the
// first is markup that now gets echoed back, pre-filled into an input and shown in
// the admin table; the second would make nodemailer treat one field as TWO
// recipients. Quotes, angle brackets, commas, semicolons and brackets are all
// excluded. The cost is rejecting exotic-but-technically-valid addresses
// (quoted local parts, internationalized domains) -- rare enough to be worth it.
const EMAIL_RE = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;

// ---------------------------------------------------------------------------
// Shared validation
// ---------------------------------------------------------------------------
function requireConsent(body) {
  if (body.consent !== true) {
    throw new ApiError(400, 'Please tick the consent box to continue.');
  }
  if (!unlockService.CONSENT_TEXT_VERSIONS.includes(body.consentTextVersion)) {
    // A stale cached page showing out-of-date wording must not be recorded as
    // consent to the CURRENT wording.
    //
    // The API console is where a developer looks first, and the 400 alone can't say WHICH side is
    // out of date: a page sending an old version (reload fixes it) looks identical to a server
    // that only knows an older version than the page (reloading does nothing -- the server needs
    // updating). So log both values. The received value is clipped and JSON-quoted (it is
    // client-supplied), and nothing about the applicant is logged.
    console.warn(`[unlock] Rejected consent version ${JSON.stringify(String(body.consentTextVersion).slice(0, 20))}: this server accepts ${unlockService.CONSENT_TEXT_VERSIONS.join(', ')}. The page and the server are out of sync -- deploy matching waby-loan.html and unlockService.js.`);
    throw new ApiError(400, 'The consent wording has been updated. Please reload the page and try again.');
  }
  return body.consentTextVersion;
}

/** Consent is OPTIONAL at the API. The current page shows no consent checkbox, so an unlock
 * normally carries no consent fields and NONE is recorded (ConsentAt / ConsentTextVersion stay
 * NULL) -- the API never fabricates a consent record the applicant did not give.
 *
 * A client that DID collect consent (an older cached page still showing the checkbox) is held to
 * exactly the rules in requireConsent(): consent must be literally true and the wording version
 * must be one this server knows. So `consent: false` is still a refusal, and a stale version is
 * still rejected rather than recorded as agreement to the current wording. Returns the version to
 * record, or null when no consent was collected. */
function readOptionalConsent(body) {
  if (body.consent === undefined && body.consentTextVersion === undefined) return null;
  return requireConsent(body);
}

// ---------------------------------------------------------------------------
// Applicant profile context (Step 1-4). Client-supplied and UNVERIFIED, so it is
// whitelisted, and anything unusable becomes null (never an error: a bad value must not
// block an unlock).
//
// EXACTLY THREE keys are ever read: loanCategory, sector, occupation -- the categorical
// context that has a column (LoanCategoryId / SectorId / OccupationId). This is a hard
// guarantee, not a habit: the page's eligibility request carries income, deductions,
// obligations, age and more, and a client can attach anything to a request body. None of
// it can reach a lead, because this function builds a NEW object from three named keys
// instead of passing the body on. Income and other financial figures are never read,
// calculated, or stored here. Category codes are shape-checked here and RESOLVED to ids in
// SQL: an unknown code simply resolves to NULL there.
// ---------------------------------------------------------------------------
function cleanCode(v) {
  const s = String(v ?? '').trim();
  return /^[A-Za-z0-9_\-]{1,50}$/.test(s) ? s : null;
}
function sanitizeProfile(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  return {
    loanCategory: cleanCode(p.loanCategory),
    sector: cleanCode(p.sector),
    occupation: cleanCode(p.occupation),
  };
}
/** Writes the profile if the request carried anything usable; a no-op otherwise, so a
 * request with no profile (an older client, or nothing filled in) never erases one. */
async function refreshProfile(leadId, rawProfile) {
  const profile = sanitizeProfile(rawProfile);
  // A category that is hidden or "Coming Soon" is never written to a lead. This deliberately DROPS the value instead of
  // rejecting the request: by now the applicant has already verified (OTP / Google), and an admin freezing a category a
  // minute earlier must not throw that verified lead away. If the lookup itself fails the value is kept (as before).
  if (profile.loanCategory) {
    try {
      const cat = await masterDataRepository.getLoanCategoryByCode(profile.loanCategory);
      if (!cat || !cat.IsActive || !cat.IsEnabled) {
        console.warn(`[leads] lead ${leadId}: loan category '${profile.loanCategory}' is not open (unknown, hidden or Coming Soon) -- not recorded on the lead`);
        profile.loanCategory = null;
      }
    } catch (err) {
      console.warn('[leads] could not check the loan category; recording it as sent:', err.message);
    }
  }
  if (!Object.values(profile).some((v) => v !== null)) return false;
  const result = await leadRepository.setLeadProfile(leadId, profile);
  // A code the page sent that matched no master row leaves that column UNCHANGED (see
  // setLeadProfile). It must never block an unlock, but it must not be silent either:
  // this line is what turns "why is SectorId NULL?" into a one-glance answer. Only master
  // codes and the lead id are logged -- no contact details.
  if (result && result.unresolved && result.unresolved.length) {
    console.warn(`[leads] lead ${leadId}: profile value(s) matched no master row, column(s) left unchanged: ${result.unresolved.join(', ')} -- check these codes exist in MasterLoanCategories / MasterSectors / MasterOccupations.`);
  }
  return true;
}

/** Same name, ignoring case and spacing? ("nimal  perera" is not a different person.) */
function sameName(a, b) {
  const norm = (v) => String(v || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return norm(a) === norm(b);
}

/** A returning phone/email can belong to a different person -- e.g. a family sharing one household
 * number. The lead keeps the latest name (a lead is a contact, not an identity), but the previous name
 * is never lost silently: it goes to the audit log, where an admin can see "name changed from X to Y".
 * Fire-and-forget by design -- logAuditEntry never throws. */
function auditNameChange(existing, newName, via) {
  if (!existing || !existing.FullName || sameName(existing.FullName, newName)) return;
  auditRepository.logAuditEntry(
    null,
    'Lead name changed',
    `Lead ID ${existing.LeadId}: "${existing.FullName}" -> "${newName}" (re-verified via ${via}; same ${via === 'google' ? 'email' : 'phone'} used by a different name)`
  );
}

function cleanName(raw) {
  const name = String(raw || '').trim().slice(0, 200);
  if (!name) throw new ApiError(400, 'Full name is required.');
  return name;
}

function cleanOptionalEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (!email) return null;
  if (!EMAIL_RE.test(email) || email.length > 200) throw new ApiError(400, 'Please provide a valid email address, or leave it blank.');
  return email;
}

function issueUnlock(leadId, lead) {
  return {
    leadId,
    token: unlockService.signUnlockToken(leadId),
    fullName: lead.fullName,
    // The address itself (not just whether one exists) goes back to its own owner
    // right after they authenticated, so the "Email me the report" dialog can
    // pre-fill it for them to confirm or correct.
    email: lead.email || null,
    hasEmail: !!lead.email,
  };
}

// ---------------------------------------------------------------------------
// Public unlock endpoints (rate-limited in leads.routes.js)
// ---------------------------------------------------------------------------
/** Tells the frontend which unlock methods this server actually supports, so the
 * modal never offers a button that can't work -- and the Google client id is
 * configured on the server rather than baked into the HTML. */
async function unlockConfig(req, res, next) {
  try {
    // offerGatingEnabled lets the page know up front whether verification is required at all.
    res.json({ ...unlockService.getUnlockConfig(), offerGatingEnabled: await featureFlags.isOfferGatingEnabled() });
  } catch (err) { next(err); }
}

function otpSend(req, res, next) {
  try {
    const phone = unlockService.normalizePhone(req.body.phone);
    if (!phone) throw new ApiError(400, 'Please enter a valid Sri Lankan phone number.');
    res.json(unlockService.sendOtp(phone));
  } catch (err) {
    next(err);
  }
}

async function otpVerify(req, res, next) {
  try {
    const fullName = cleanName(req.body.fullName);
    const phone = unlockService.normalizePhone(req.body.phone);
    if (!phone) throw new ApiError(400, 'Please enter a valid Sri Lankan phone number.');
    const email = cleanOptionalEmail(req.body.email);
    const consentTextVersion = readOptionalConsent(req.body);

    if (!unlockService.demoOtpEnabled()) {
      throw new ApiError(503, 'Phone verification is not available right now. Please sign in with Google instead.');
    }
    if (!unlockService.verifyOtp(phone, req.body.code)) {
      throw new ApiError(401, 'That code is incorrect. Please try again.');
    }

    const existing = await leadRepository.findLeadByPhone(phone);
    let leadId;
    if (existing) {
      leadId = existing.LeadId;
      auditNameChange(existing, fullName, 'otp');
      await leadRepository.updateVerifiedLead(leadId, { fullName, phone, email, verifiedVia: 'otp', consentTextVersion });
    } else {
      leadId = await leadRepository.createVerifiedLead({ fullName, phone, email, verifiedVia: 'otp', consentTextVersion });
    }
    await refreshProfile(leadId, req.body.profile);
    res.json(issueUnlock(leadId, { fullName, email: email || (existing && existing.Email) || null }));
  } catch (err) {
    next(err);
  }
}

async function googleUnlock(req, res, next) {
  try {
    const consentTextVersion = readOptionalConsent(req.body);
    // Name and email come from the VERIFIED token payload -- never from the
    // request body, which a client could set to anything.
    const { email, fullName } = await unlockService.verifyGoogleCredential(req.body.credential);

    const existing = await leadRepository.findLeadByEmail(email);
    let leadId;
    if (existing) {
      leadId = existing.LeadId;
      auditNameChange(existing, fullName, 'google');
      await leadRepository.updateVerifiedLead(leadId, { fullName, phone: null, email, verifiedVia: 'google', consentTextVersion });
    } else {
      leadId = await leadRepository.createVerifiedLead({ fullName, phone: null, email, verifiedVia: 'google', consentTextVersion });
    }
    await refreshProfile(leadId, req.body.profile);
    res.json(issueUnlock(leadId, { fullName, email }));
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Applicant actions -- guarded by requireUnlockToken, which sets req.lead from
// the VERIFIED token. The lead id is never read from the request body.
// ---------------------------------------------------------------------------
const OFFER_TRIGGERS = ['apply_card', 'apply_modal'];

async function setOffer(req, res, next) {
  try {
    const offer = emailService.sanitizeOffer(req.body.offer);
    if (!offer.bankName) throw new ApiError(400, 'Missing offer details.');
    if (!OFFER_TRIGGERS.includes(req.body.sourceTrigger)) throw new ApiError(400, 'Unrecognized request source.');
    const loanCategory = String(req.body.loanCategory || '').slice(0, 30) || null;

    // Anonymous mode (offer gating is OFF): there is no lead to attach the offer to and no contact details to
    // call back, so nothing is stored. Validated above so a malformed request is still a 400; the answer says
    // plainly that nothing was recorded, so a caller never mistakes it for a submitted request.
    if (req.anonymous) return res.json({ success: true, anonymous: true, recorded: false });

    const lead = await leadRepository.getLeadById(req.lead.leadId);
    if (!lead) throw new ApiError(404, 'Lead not found.');

    // Profile first, so the offer snapshot (written next) wins for amount/term.
    await refreshProfile(req.lead.leadId, req.body.profile);
    await leadRepository.setLeadOffer(req.lead.leadId, { ...offer, loanCategory, sourceTrigger: req.body.sourceTrigger });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

async function consultantRequest(req, res, next) {
  try {
    // A callback needs someone to call. In anonymous mode no contact details are collected, so this cannot be
    // honoured -- and answering "success" would promise the visitor a call that will never happen. The page hides
    // the button in this mode; this is the honest answer for any client that sends it anyway.
    if (req.anonymous) throw new ApiError(409, 'Callback requests are not available right now. Please contact the bank directly.');
    const lead = await leadRepository.getLeadById(req.lead.leadId);
    if (!lead) throw new ApiError(404, 'Lead not found.');
    await refreshProfile(req.lead.leadId, req.body.profile);
    await leadRepository.markConsultantRequest(req.lead.leadId);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** "Download PDF": the report itself is produced in the browser, so this only records, on the
 * applicant's lead, which offer they downloaded a report for. Token-guarded; the lead id comes
 * from the verified token. Same validation as the email path, without the address. */
async function reportDownload(req, res, next) {
  try {
    const offer = emailService.sanitizeOffer(req.body.offer);
    if (!offer.bankName) throw new ApiError(400, 'Missing offer details.');
    const loanCategory = String(req.body.loanCategory || '').slice(0, 30) || null;
    if (req.anonymous) return res.json({ success: true, anonymous: true, offerRecorded: false }); // no lead -> nothing to record
    const lead = await leadRepository.getLeadById(req.lead.leadId);
    if (!lead) throw new ApiError(404, 'Lead not found.');
    await refreshProfile(req.lead.leadId, req.body.profile);
    const { offerRecorded } = await leadRepository.recordReportDownload(req.lead.leadId, { offer, loanCategory });
    res.json({ success: true, offerRecorded });
  } catch (err) {
    next(err);
  }
}

async function emailReport(req, res, next) {
  try {
    const mode = emailService.deliveryMode();
    // Checked first, so nothing is stored for a send that can't happen.
    if (mode === 'unavailable') {
      throw new ApiError(503, 'Email delivery is not set up yet. Please use Download instead.');
    }
    // Anonymous mode: no lead exists, so there is no stored address or name -- the applicant must type the address,
    // and nothing is recorded afterwards (see the guarded block below). The message is greeted "Hi there".
    const lead = req.anonymous ? { FullName: null, Email: null } : await leadRepository.getLeadById(req.lead.leadId);
    if (!lead) throw new ApiError(404, 'Lead not found.');

    // The dialog sends the address the applicant confirmed or corrected; the stored
    // one is only a fallback.
    const email = cleanOptionalEmail(req.body.email) || lead.Email;
    if (!email) throw new ApiError(400, 'Enter the email address to send the report to.');
    const offer = emailService.sanitizeOffer(req.body.offer);
    if (!offer.bankName) throw new ApiError(400, 'Missing offer details.');
    const loanCategory = String(req.body.loanCategory || '').slice(0, 30) || null;

    // Recorded in BOTH modes: the lead keeps the address and the offer they asked a
    // report for, which is real information about their interest whether or not an
    // email actually goes out. (See recordReportEmail for why the offer snapshot
    // won't overwrite an existing callback request.)
    if (!req.anonymous) {
      await refreshProfile(req.lead.leadId, req.body.profile);
      await leadRepository.recordReportEmail(req.lead.leadId, { email, offer, loanCategory });
    }

    if (mode === 'simulated') {
      emailService.simulateReportEmail({ to: email, lead, offer });
    } else {
      try {
        await emailService.sendReportEmail({ to: email, lead, offer: req.body.offer });
      } catch (sendErr) {
        console.error('[leads] Failed to send report email:', sendErr.message);
        throw new ApiError(502, 'Could not send the email right now. Please try Download instead.');
      }
    }
    // `simulated` is returned so the UI never has to guess whether a real email left.
    res.json({ sent: true, simulated: mode === 'simulated', email });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Admin (unchanged behavior)
// ---------------------------------------------------------------------------
async function list(req, res, next) {
  try {
    const requested = Number(req.query.limit) || 100;
    const limit = Math.min(Math.max(requested, 1), 500);
    res.json(await leadRepository.getRecentLeads(limit));
  } catch (err) {
    next(err);
  }
}

async function statuses(req, res, next) {
  try { res.json(await leadRepository.listLeadStatuses()); } catch (err) { next(err); }
}

async function updateStatus(req, res, next) {
  try {
    const leadId = Number(req.params.id);
    const { status, notes, assignedToUserId } = req.body;
    if (!Number.isInteger(leadId) || leadId <= 0) return next(new ApiError(400, 'Invalid lead id.'));
    await leadRepository.updateLeadStatus(leadId, { status, notes, assignedToUserId }, req.user.username);
    const detailParts = [];
    if (status) detailParts.push(`status → ${status}`);
    if (notes !== undefined) detailParts.push('notes updated');
    if (assignedToUserId !== undefined) detailParts.push(`assigned to user ${assignedToUserId}`);
    auditRepository.logAuditEntry(req.user.userId, 'Updated lead', `Lead ID ${leadId}: ${detailParts.join(', ') || 'no change'}`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

module.exports = { reportDownload, unlockConfig, otpSend, otpVerify, googleUnlock, setOffer, consultantRequest, emailReport, list, updateStatus, statuses };
