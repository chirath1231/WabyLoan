const eligibilityService = require('../services/eligibilityService');
const { ApiError } = require('../middleware/errorHandler');
const localization = require('../services/localizationService');
const masterDataRepository = require('../repositories/masterDataRepository');

/**
 * POST /api/eligibility/evaluate
 * This is what Step 5 of the front-end calls once the applicant has completed
 * Steps 1-4 — replaces the in-browser runEligibilityEngine() call entirely.
 */
async function evaluate(req, res, next) {
  try {
    const { loanCategory, sector, occupation } = req.body;
    if (!loanCategory) return next(new ApiError(400, 'loanCategory is required'));
    if (!sector) return next(new ApiError(400, 'sector is required'));
    if (!occupation) return next(new ApiError(400, 'occupation is required'));

    // Only categories that are open for applicants can be evaluated. The page greys out a "Coming Soon" card, but anyone can
    // call this API directly, so the rule is enforced here too. A lookup failure is a 500, never a silent pass.
    const category = await masterDataRepository.getLoanCategoryByCode(String(loanCategory));
    if (!category || !category.IsActive) return next(new ApiError(400, `Unknown loan category "${String(loanCategory).slice(0, 40)}".`));
    if (!category.IsEnabled) return next(new ApiError(400, `${category.Label} is coming soon and cannot be evaluated yet.`));

    const result = await eligibilityService.evaluateEligibility(req.body);
    // The engine itself always works in English. ?lang=si|ta only ADDS bankNameLocal / productNameLocal / remarksLocal
    // (+ localeStatus) to each row afterwards; English requests are answered exactly as before. The unlock gate wraps
    // res.json, so it sees (and, for hidden offers, strips) these extra fields exactly like the English ones.
    const ctx = await localization.contextFor(req);
    res.json(ctx ? localization.localizeEvaluation(result, ctx) : result);
  } catch (err) {
    next(err);
  }
}

module.exports = { evaluate };
