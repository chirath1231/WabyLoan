const unlockService = require('../services/unlockService');
const featureFlags = require('../services/featureFlags');
const { ApiError } = require('./errorHandler');

// How many regular (non-sponsored) offers a not-yet-unlocked applicant sees in
// full. Ranking is the order evaluateEligibility() already returns: ascending
// total cost of credit, i.e. the cheapest offers first -- so "top 2" is the two
// genuinely best-value offers, not an arbitrary pair.
const FREE_OFFER_COUNT = 2;

/** Pure function -- takes the eligibility response body and returns the version
 * a LOCKED applicant is allowed to receive. No req/res, so it can be tested
 * directly.
 *
 * What a locked applicant gets:
 *  - the top FREE_OFFER_COUNT regular offers, complete and unmodified;
 *  - every SPONSORED offer, complete and unmodified (it's a paid "Featured
 *    Partner" placement that renders outside the ranked comparison -- hiding it
 *    behind a signup wall would defeat what the sponsor is paying for, and it
 *    isn't counted against the free allowance either);
 *  - for the rest, only a teaser per BANK (name, logo, type -- no rate, EMI,
 *    amount, or product name). One teaser per bank, not per product: repeating
 *    a bank would reveal how many products it has, and "N more banks" is the
 *    honest unit for the unlock message;
 *  - a `gate` summary so the UI can show real numbers instead of hardcoded
 *    ones, including the single highest loan ceiling across ALL offers -- an
 *    aggregate the amount slider needs to keep its true range, which names no
 *    bank and reveals no individual offer.
 * `ineligible` is passed through untouched: those entries carry reasons, not
 * offers, and the "why aren't other banks shown" UI depends on them. */
function trimEligibilityResponse(body, freeCount = FREE_OFFER_COUNT) {
  if (!body || !Array.isArray(body.eligible)) return body; // errors / unexpected shapes pass through

  const eligible = body.eligible;
  const regular = eligible.filter((e) => !e.bankSponsored);
  const freeSet = new Set(regular.slice(0, freeCount));

  const maxLoanAcrossAll = Math.max(0, ...eligible.map((e) => Number(e.maxLoan) || 0));
  const uncappedMaxLoanAcrossAll = Math.max(0, ...eligible.map((e) => Number(e.uncappedMaxLoan ?? e.maxLoan) || 0));
  // Smallest positive EMI across ALL offers (0 if there are none). Like the loan
  // ceilings above, it names no bank -- it lets the Quick Summary say something
  // TRUE about the whole result set ("lowest EMI from LKR X") instead of
  // misleadingly presenting the best of just the two visible offers as the best overall.
  const emis = eligible.map((e) => Number(e.emi)).filter((n) => Number.isFinite(n) && n > 0);
  const lowestEmiAcrossAll = emis.length ? Math.min(...emis) : 0;

  const shownBankIds = new Set();
  const output = [];
  let hiddenOfferCount = 0;
  const teaserBanks = new Map();

  for (const offer of eligible) {
    if (offer.bankSponsored || freeSet.has(offer)) {
      output.push(offer);
      shownBankIds.add(offer.bankId);
    }
  }
  for (const offer of eligible) {
    if (offer.bankSponsored || freeSet.has(offer)) continue;
    hiddenOfferCount++;
    if (!shownBankIds.has(offer.bankId) && !teaserBanks.has(offer.bankId)) {
      teaserBanks.set(offer.bankId, {
        locked: true,
        ineligible: false,
        bankId: offer.bankId,
        bankName: offer.bankName,
        // The bank's name is already public in a teaser, so its translation is too (present only on ?lang=si|ta requests).
        ...(offer.bankNameLocal !== undefined ? { bankNameLocal: offer.bankNameLocal } : {}),
        bankType: offer.bankType,
        bankLogoUrl: offer.bankLogoUrl,
      });
    }
  }
  output.push(...teaserBanks.values());

  return {
    ...body,
    eligible: output,
    gate: {
      locked: hiddenOfferCount > 0,
      freeCount,
      lockedBankCount: teaserBanks.size,
      hiddenOfferCount,
      maxLoanAcrossAll,
      uncappedMaxLoanAcrossAll,
      lowestEmiAcrossAll,
    },
  };
}

/** What an applicant receives when offer gating is switched OFF (anonymous mode): the response untouched --
 * every offer complete, no `gate` object -- plus `anonymousMode: true`, which tells the page that the applicant
 * actions work without a verified lead. It comes from the SAME cached flag read that decided to skip the trim, so
 * the page can never believe "anonymous" while the server still enforces the gate. */
function markAnonymous(body) {
  if (!body || !Array.isArray(body.eligible)) return body;
  return { ...body, anonymousMode: true };
}

/** Mounted in front of POST /api/eligibility/evaluate.
 *  - A valid unlock token passes through untouched (as before).
 *  - Gating ON (the default, and the fail-safe): everyone else gets the trimmed response.
 *  - Gating OFF (FeatureFlag_OfferGatingEnabled = 0): everyone else gets ALL offers, marked anonymousMode.
 * Wrapping res.json (rather than editing the controller) means this works without modifying the existing
 * eligibility route/controller. Anything that isn't a valid token -- missing, expired, tampered -- is simply
 * "locked" (or anonymous); it never errors, since that is a normal, expected state, not a failure. */
async function unlockGate(req, res, next) {
  const unlocked = !!unlockService.verifyUnlockToken(req.get('X-Unlock-Token'));
  if (unlocked) return next();
  const gatingOn = await featureFlags.isOfferGatingEnabled(); // never throws; fails closed (true)
  const originalJson = res.json.bind(res);
  res.json = (body) => originalJson(gatingOn ? trimEligibilityResponse(body) : markAnonymous(body));
  next();
}

/** Guards the applicant-facing /me/* routes. Unlike unlockGate, a missing or invalid token here is an error
 * WHILE GATING IS ON: these routes act on one specific lead, and the token is the only proof the caller is that
 * lead's verified owner. req.lead.leadId comes from the verified token -- never from the request body, so a
 * caller can't act on someone else's lead by sending a different id.
 *
 * When gating is OFF there are no leads, so an unauthenticated caller is let through as ANONYMOUS:
 * req.lead = null and req.anonymous = true. Handlers must check req.anonymous and must never touch a lead.
 * A caller WITH a valid token is still treated as that lead even while the flag is off. No special "anonymous
 * token" is issued: an anonymous caller has no identity and no privilege beyond what is already public, so there
 * is nothing to sign or forge. (Abuse -- e.g. using the email route as a mail relay -- is handled by rate limits
 * in leads.routes.js, not by tokens.) */
async function requireUnlockToken(req, res, next) {
  const verified = unlockService.verifyUnlockToken(req.get('X-Unlock-Token'));
  if (verified) { req.lead = verified; req.anonymous = false; return next(); }
  const gatingOn = await featureFlags.isOfferGatingEnabled();
  if (!gatingOn) { req.lead = null; req.anonymous = true; return next(); }
  next(new ApiError(401, 'Please unlock your offers first.'));
}

module.exports = { trimEligibilityResponse, markAnonymous, unlockGate, requireUnlockToken, FREE_OFFER_COUNT };
