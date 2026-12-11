const productRepository = require('../repositories/productRepository');
const bankRepository = require('../repositories/bankRepository');
const companyListRepository = require('../repositories/companyListRepository');
const masterDataRepository = require('../repositories/masterDataRepository');

/**
 * Server-side port of the front-end's runEligibilityEngine(). This is now a
 * FULL port, not a partial one — ported directly from the still-present (but
 * unused) client-side engine in waby-loan.html, matching its formulas and
 * gates exactly rather than re-deriving them:
 *   - Vehicle leasing asset/down-payment caps
 *   - Existing-loan settlement mode (net cash-in-hand)
 *   - Retirement-age and product-level maturity-age tenure capping
 *   - Joint-applicant combined income (housing loans only, matching the
 *     client's own category restriction)
 *   - Professional Scheme discounted-rate variants shown side-by-side with
 *     the General Scheme, for Personal Loan applicants in an eligible profession
 *   - Flat-rate EMI calculation (not just reducing-balance)
 *
 * Deliberate scope boundary, unchanged from the original port: the applicant's
 * base income (baseIncome in the request) is computed client-side from their
 * payslip entry (manual/simple/itemized/uploaded-items — several UI modes with
 * no eligibility-relevant logic of their own) and sent as a single number.
 * Duplicating that whole data-entry surface here would be scope creep — this
 * service's job starts once a base income figure already exists.
 */

/* ---------- Amortization math ---------- */

function calculateEmi(principal, annualRatePct, termMonths) {
  if (principal <= 0 || termMonths <= 0) return 0;
  const monthlyRate = annualRatePct / 100 / 12;
  if (monthlyRate === 0) return principal / termMonths;
  const factor = Math.pow(1 + monthlyRate, termMonths);
  return (principal * monthlyRate * factor) / (factor - 1);
}

function maxLoanFromEmiCapacity(emiCapacity, annualRatePct, termMonths) {
  if (emiCapacity <= 0 || termMonths <= 0) return 0;
  const monthlyRate = annualRatePct / 100 / 12;
  if (monthlyRate === 0) return emiCapacity * termMonths;
  const factor = Math.pow(1 + monthlyRate, termMonths);
  return (emiCapacity * (factor - 1)) / (monthlyRate * factor);
}

/** Flat-rate products charge interest on the full original principal for the
 * whole term, not the declining balance — ported exactly from the client's
 * reversePrincipalFromEMIFlat()/emiFromPrincipalFlat(). */
function calculateEmiFlat(principal, annualRatePct, termMonths) {
  if (termMonths <= 0) return 0;
  const years = termMonths / 12;
  return (principal * (1 + (annualRatePct / 100) * years)) / termMonths;
}

function maxLoanFromEmiFlatCapacity(emiCapacity, annualRatePct, termMonths) {
  if (termMonths <= 0) return 0;
  const years = termMonths / 12;
  const totalRateFactor = 1 + (annualRatePct / 100) * years;
  return (emiCapacity * termMonths) / totalRateFactor;
}

function clampValue(n, min, max) {
  let v = n;
  if (min != null) v = Math.max(v, min);
  if (max != null) v = Math.min(v, max);
  return v;
}

/* ---------- Category-specific helpers ---------- */

/** Vehicle/housing loans are capped against the asset's value minus the down
 * payment — a bank can never finance more than the asset is actually worth.
 * Ported from getAssetCap(). */
function getAssetCap(applicant) {
  if (applicant.loanCategory === 'vehicle' && applicant.vehicleValuation) {
    const dp = (applicant.vehicleDownPaymentPct ?? 20) / 100;
    const value = Number(applicant.vehicleValuation);
    return { downPayment: value * dp, cap: value * (1 - dp) };
  }
  if (applicant.loanCategory === 'housing' && applicant.propertyValue) {
    const dp = (applicant.housingDownPaymentPct ?? 20) / 100;
    const value = Number(applicant.propertyValue);
    return { downPayment: value * dp, cap: value * (1 - dp) };
  }
  return null;
}

/** Sri Lankan leasing rules: a vehicle older than 15 years (manufacture year)
 * isn't eligible for financing at all. Ported from vehicleAgeIneligible(). */
function isVehicleTooOld(applicant) {
  if (applicant.loanCategory !== 'vehicle' || !applicant.vehicleYear) return false;
  return new Date().getFullYear() - Number(applicant.vehicleYear) > 15;
}

/** Housing-only legal fee, capped — ported from getLegalFee(). */
function getLegalFee(applicant) {
  if (applicant.loanCategory !== 'housing' || !applicant.propertyValue) return 0;
  const pct = applicant.legalFeePct ?? 1;
  const cap = applicant.legalFeeCap ?? 150000;
  return Math.min(Number(applicant.propertyValue) * (pct / 100), cap);
}

/** Retirement-age tenure cap: years remaining until the applicant's own stated
 * (or default) retirement age. A term that would run past this is impossible,
 * not just capped — ported from getRetirementCapYears(). */
function getRetirementCapYears(applicant, systemSettings) {
  const retireAt = Number(applicant.retirementAge || systemSettings.retirementAge || 60);
  return Math.max(retireAt - Number(applicant.age || 0), 0);
}

/** Joint applicant income only ever applies to Housing Loans — a defensive
 * category check exists here for the same reason it exists client-side: a
 * stale joint-applicant flag from a prior Housing session must never leak
 * into a different category's calculation. */
function jointApplicantIncomeContribution(applicant) {
  if (applicant.loanCategory !== 'housing') return 0;
  return applicant.jointApplicant ? Number(applicant.coApplicantIncome || 0) : 0;
}

/** Base + joint applicant (housing only) + weighted OT + weighted other income.
 * Ported from computeQualifyingIncome(), now including the joint-applicant term
 * the original partial port was missing. */
/** Sector policy is an absolute ceiling, checked before the product's own flag
 * is even consulted — this is deliberately different from every other gate in
 * this file, which operate purely at the product level. A restricted sector
 * (Government/Semi-Government today) can never have OT or Other Income count
 * toward eligibility, regardless of what any individual product — including an
 * unrestricted "All Sectors" one — has configured. Fail-closed: a sector with
 * no SectorIncomePolicies row (applicant.sectorIncomePolicy undefined) is
 * treated as fully disallowed, never as permissive-by-default. */
/** Resolves the actual rate a product charges for a specific requested term and
 * rate type (Fixed or Variable), given its configured tiers. Falls back to the
 * product's own flat FixedRate/VariableRate when it has no tiers at all for that
 * rate type yet — the explicit mid-migration path, letting products be moved
 * onto real tiered pricing gradually rather than needing a hard cutover.
 *
 * A tier's own rate is resolved from whichever pricing mechanism it actually
 * has populated (checked directly on the tier's data, not assumed from
 * rateTypeCode) — a flat FixedRateValue if present, otherwise
 * currentAwplr + MarginOverAwplr floored at FloorRate. This deliberately
 * supports a 'variable'-type tier that's still just a flat migrated number
 * (no real margin configured yet) without needing a separate flag anywhere —
 * exactly the shape the migration script's backfill produces.
 *
 * Returns null (not a guessed nearby tier) if the term falls in a genuine gap
 * between tiers — a wrong number silently substituted for a bank's real,
 * published rate is worse than correctly treating that term as unavailable
 * for this specific product. */
/** Resolves the actual rate a product charges for a specific requested term
 * (in whole years — the app's own Step 4/5 sliders never request anything
 * else) and rate type (Fixed or Variable), given its configured tiers.
 * Rate/FixedRate/VariableRate no longer exist on LoanProducts at all — a
 * product with no tiers for a given rate type simply doesn't offer that rate
 * type, full stop, with nothing left to fall back to. This is a deliberate,
 * permanent change from the tiers feature's original design (which supported
 * a gradual, mid-migration fallback to a flat column) — every active product
 * must have at least one tier per rate type it actually offers.
 *
 * A tier's own rate is resolved from whichever pricing mechanism it actually
 * has populated (checked directly on the tier's data, not assumed from
 * rateTypeCode) — a flat FixedRateValue if present, otherwise
 * currentAwplr + MarginOverAwplr floored at FloorRate. This supports a
 * 'variable'-type tier that's just a flat migrated number (no real margin
 * configured) without needing a separate flag anywhere.
 *
 * Returns null (not a guessed nearby tier) if the term falls in a genuine gap
 * between tiers, or if this rate type isn't offered at all — a wrong number
 * silently substituted for a bank's real, published rate is worse than
 * correctly treating that term/rate-type as unavailable for this product. */
/** Which CBSL benchmark a product's variable (margin) tiers float on, and whether it is usable.
 *
 * A product with a BenchmarkRateId uses exactly that benchmark. Only a product with NO benchmark chosen falls back to
 * the default (SystemSettings.DefaultBenchmarkCode, 'MONTHLY' unless changed). A product whose chosen benchmark is
 * unusable is NOT silently moved to the default -- it simply cannot price a variable rate, which is the honest outcome.
 *
 * `rate` is null whenever the benchmark cannot be trusted: no value, not a number, zero/negative, or the benchmark is
 * switched off. Callers must treat a null rate as "no variable tier for this product" -- never as 0.
 *
 * `benchmarks` is { byCode: Map(code -> row), defaultCode } built once per evaluation. */
function resolveBenchmark(product, benchmarks) {
  let code = null, label = null, rawRate = null, asOfDate = null, active = true, usedDefault = false;
  if (product && product.BenchmarkRateId != null) {
    code = product.BenchmarkCode ?? null;
    label = product.BenchmarkLabel ?? code;
    rawRate = product.BenchmarkRateValue;
    asOfDate = product.BenchmarkAsOfDate ?? null;
    active = product.BenchmarkIsActive !== false && product.BenchmarkIsActive !== 0;
  } else {
    const row = benchmarks && benchmarks.byCode && benchmarks.defaultCode ? benchmarks.byCode.get(benchmarks.defaultCode) : null;
    usedDefault = true;
    if (row) {
      code = row.Code; label = row.Label; rawRate = row.RateValue; asOfDate = row.AsOfDate ?? null;
      active = row.IsActive !== false && row.IsActive !== 0;
    } else {
      code = benchmarks ? benchmarks.defaultCode ?? null : null; label = code;
    }
  }
  const n = rawRate === null || rawRate === undefined || rawRate === '' ? NaN : Number(rawRate);
  const usable = active && Number.isFinite(n) && n > 0;
  return { code, label, rate: usable ? n : null, asOfDate, usedDefault };
}

/** Resolves the actual rate a product charges for a specific requested term
 * (in whole years — the app's own Step 4/5 sliders never request anything
 * else) and rate type (Fixed or Variable), given its configured tiers.
 * Rate/FixedRate/VariableRate no longer exist on LoanProducts at all — a
 * product with no tiers for a given rate type simply doesn't offer that rate
 * type, full stop, with nothing left to fall back to. Every active product
 * must have at least one tier per rate type it actually offers.
 *
 * A tier's own rate is resolved from whichever pricing mechanism it actually
 * has populated (checked directly on the tier's data, not assumed from
 * rateTypeCode) — a flat FixedRateValue if present (no benchmark involved, so
 * a flat-number 'variable' tier keeps working with no benchmark at all),
 * otherwise benchmark + MarginOverAwplr floored at FloorRate.
 *
 * Returns null (never a guessed nearby tier, never "0 + margin") when:
 *  - the product doesn't offer this rate type, or the term falls in a gap between tiers;
 *  - the tier floats on a benchmark that has no usable value (see resolveBenchmark()).
 * Otherwise returns { rate, benchmark } where `benchmark` is null for a flat rate and
 * { code, label, rate, asOfDate, margin, floorRate } for a benchmark-linked one. */
function resolveTierRate(product, termYears, rateTypeCode, benchmark) {
  const tiers = (product.interestRateTiers || []).filter(t => t.RateTypeCode === rateTypeCode);
  if (tiers.length === 0) return null; // this product doesn't offer this rate type at all
  const tier = tiers.find(t => termYears >= t.MinTermYears && termYears <= t.MaxTermYears);
  if (!tier) return null; // genuine gap in configured tiers for this term
  if (tier.FixedRateValue != null) return { rate: Number(tier.FixedRateValue), benchmark: null };
  if (tier.MarginOverAwplr != null) {
    const benchRate = benchmark && Number.isFinite(Number(benchmark.rate)) && Number(benchmark.rate) > 0 ? Number(benchmark.rate) : null;
    if (benchRate === null) return null; // SAFETY: an unusable benchmark means no variable rate, not a rate that is just the margin
    const floating = benchRate + Number(tier.MarginOverAwplr);
    const rate = tier.FloorRate != null ? Math.max(floating, Number(tier.FloorRate)) : floating;
    return {
      rate,
      benchmark: { code: benchmark.code, label: benchmark.label, rate: benchRate, asOfDate: benchmark.asOfDate ?? null, margin: Number(tier.MarginOverAwplr), floorRate: tier.FloorRate != null ? Number(tier.FloorRate) : null },
    };
  }
  return null; // malformed tier row (neither mechanism populated) — should be prevented by the DB constraint, but never trust that alone
}

function computeQualifyingIncome(applicant, product) {
  let gross = Number(applicant.baseIncome || 0);
  gross += jointApplicantIncomeContribution(applicant);

  const policy = applicant.sectorIncomePolicy || { otAllowed: false, otherIncomeAllowed: false };

  const otAllowed = policy.otAllowed && product.OtIncluded !== false;
  if (otAllowed) {
    const otPct = product.OtPct ?? 100;
    gross += (applicant.otMonthlyAverage || 0) * (otPct / 100);
  }

  const otherIncomeAllowed = policy.otherIncomeAllowed && product.OtherIncomeIncluded !== false;
  const otherIncomePct = otherIncomeAllowed ? product.OtherIncomePct || 0 : 0;
  if (otherIncomePct > 0) {
    gross += (applicant.otherIncomeMonthly || 0) * (otherIncomePct / 100);
  }

  // Itemized deductions (EPF, APIT, etc. — Step 3's "Add itemized breakdown"
  // toggle) reduce the applicant's actual net qualifying income, so they must
  // come off HERE, before the product's DTI/repayment-capacity percentage is
  // applied to it — not subtracted afterward, directly from the resulting EMI
  // capacity. Those are mathematically different operations: a deduction
  // taken post-percentage is effectively only "worth" the deduction's full
  // value regardless of the DTI rate, whereas a deduction taken pre-percentage
  // (correct here) reduces the income base the DTI rate itself applies to —
  // this was the actual source of the reported discrepancy (previously
  // applied at the emiCapacity stage in evaluateProduct(), one step too late).
  gross -= Number(applicant.fixedDeductions || 0);

  return Math.max(gross, 0);
}

/** True when the applicant's occupation is flagged as eligible for the
 * discounted Professional Scheme (MasterOccupations.IsSpecialScheme). */
async function isEligibleProfession(applicant) {
  if (!applicant.occupation) return false;
  const occupations = await masterDataRepository.getOccupations();
  const occ = occupations.find((o) => o.Code === applicant.occupation);
  return occ ? !!occ.IsSpecialScheme : false;
}

/** Documentation charge in LKR.
 *  - 'fixed'  : the stated LKR amount, exactly. Min/Max are deliberately ignored (a flat fee has no bounds, and any
 *               stale Min/Max left over from when the product was '% of loan' must not alter it).
 *  - otherwise: loanAmount * value / 100, then bounded by Min (Math.max) and/or Max (Math.min) when they are set. */
function calculateDocCharge(basis, value, loanAmount, min, max) {
  if (basis === 'fixed') return Math.max(Number(value) || 0, 0);
  const pctValue = loanAmount * ((value || 0) / 100);
  return clampValue(pctValue, min, max);
}

/**
 * Evaluates one product against one applicant profile. schemeApplied is true
 * only when the applicant is in an eligible profession AND this specific
 * product targets that profession by name — an unrestricted product never
 * counts as a "scheme", even for an eligible applicant (ported exactly from
 * the client's schemeApplied IIFE).
 */
async function evaluateProduct(product, bank, applicant, employerApprovedOnThisList, systemSettings) {
  // --- Sector gate (bank-level allow-list) ---
  if (bank.allowedSectors.length > 0 && applicant.sector && !bank.allowedSectors.includes(applicant.sector)) {
    return { ineligible: true, reason: 'This bank does not currently serve your employment sector.', shortReason: '❌ Sector Not Served By This Bank' };
  }

  const targetOccupations = product.targetOccupations || [];
  let schemeApplied = false;

  if (!product.CommonLoan) {
    if (targetOccupations.length > 0 && applicant.occupation && !targetOccupations.includes(applicant.occupation)) {
      return { ineligible: true, reason: 'Restricted to specific occupations.', shortReason: '❌ Occupation Restricted' };
    }
    if (product.EligibleSectorCode && applicant.sector && product.EligibleSectorCode !== applicant.sector) {
      return { ineligible: true, reason: `Restricted to ${product.EligibleSectorCode.replace('_', ' ')} sector employees.`, shortReason: '❌ Sector Restricted' };
    }
    if (product.TargetGender !== 'all' && applicant.gender && product.TargetGender !== applicant.gender) {
      return { ineligible: true, reason: 'Not open to your gender for this product.', shortReason: '❌ Gender Restricted' };
    }
    schemeApplied = (await isEligibleProfession(applicant)) && targetOccupations.length > 0 && targetOccupations.includes(applicant.occupation);
  }

  if (product.CompaniesListRequired && !employerApprovedOnThisList) {
    const qualifyingIncomeForOverride = computeQualifyingIncome(applicant, product);
    const threshold = systemSettings.unapprovedEmployerSalaryOverrideThreshold;
    if (qualifyingIncomeForOverride < threshold) {
      return {
        ineligible: true,
        reason: `Requires employer on bank's approved list or minimum net salary of LKR ${threshold.toLocaleString()}`,
        shortReason: '❌ Employer Not On Approved List',
      };
    }
  }

  if (isVehicleTooOld(applicant)) {
    return { ineligible: true, reason: 'Vehicle exceeds 15-year manufacture age limit for leasing.', shortReason: '❌ Vehicle Too Old For Leasing' };
  }

  const ageCapYears = getRetirementCapYears(applicant, systemSettings);
  if (ageCapYears <= 0) {
    return { ineligible: true, reason: 'Applicant age plus loan tenure exceeds the retirement-age policy limit.', shortReason: '❌ Exceeds Retirement Age Limit' };
  }

  if (applicant.age != null) {
    if (product.AgeMin != null && applicant.age < product.AgeMin) {
      return { ineligible: true, reason: `Minimum age is ${product.AgeMin}.`, shortReason: '❌ Below Minimum Age' };
    }
  }

  const requestedTermYears = applicant.termYears || 5;

  // Applicant's own retirement-age ceiling — a hard check here for server-side
  // integrity (Step 4's own sliders already prevent the applicant from
  // requesting more than this via the UI, so this rarely fires in practice,
  // but a direct API call or a future UI bug shouldn't be able to bypass it).
  // This was previously folded silently into the Math.min() clamp below
  // (removed) — without an explicit check here, removing that clamp would
  // have meant a request exceeding this cap was no longer caught at all, not
  // even softly. Kept as its own, distinct reason from the product-level
  // tenure bounds below: it's about the applicant's own age, not this
  // product's configuration, and the Step 5 exclusion-summary category for
  // tenure specifically means "try adjusting your term preference" — which
  // can't fix a retirement-age ceiling the applicant is already up against.
  if (requestedTermYears > ageCapYears) {
    return { ineligible: true, reason: `Your requested ${requestedTermYears}-year term would take you past the retirement-age policy limit for this sector.`, shortReason: '❌ Exceeds Retirement Age Limit' };
  }

  // Product's own valid tenure range, hard-enforced (no soft capping/clamping
  // anymore, per business decision). RepaymentPeriodMaxYears and MaxTermYears
  // are treated as complementary, independently-settable tightening bounds —
  // the effective ceiling is the tighter of whichever are actually set.
  // Deliberately NOT product.RepaymentPeriodMaxYears ?? product.MaxTermYears,
  // which would produce an incorrect 0-year ceiling (rejecting every
  // request) if neither happens to be set on a given product — falls back to
  // the bank's own cross-category cap only when truly neither is configured,
  // matching this fallback's prior role in the old clamp.
  const maxYearCandidates = [product.RepaymentPeriodMaxYears, product.MaxTermYears].filter(v => v != null);
  const effectiveMaxYears = maxYearCandidates.length > 0
    ? Math.min(...maxYearCandidates)
    : (bank.maxTermYearsByCategory[applicant.loanCategory] ?? 5);

  if (requestedTermYears > effectiveMaxYears) {
    return {
      ineligible: true,
      reason: `This product's maximum term is ${effectiveMaxYears} year${effectiveMaxYears === 1 ? '' : 's'} — shorter than your requested ${requestedTermYears} years.`,
      shortReason: '❌ Tenure Exceeds Product Maximum',
      exclusionCategory: 'tenure',
    };
  }
  if (product.RepaymentPeriodMinYears != null && requestedTermYears < product.RepaymentPeriodMinYears) {
    return {
      ineligible: true,
      reason: `This product requires a minimum term of ${product.RepaymentPeriodMinYears} years — longer than your requested ${requestedTermYears} years.`,
      shortReason: '❌ Tenure Below Product Minimum',
      exclusionCategory: 'tenure',
    };
  }

  const termYears = requestedTermYears;
  const termMonths = termYears * 12;

  if (applicant.age != null && product.AgeMaxAtMaturity != null) {
    const ageAtMaturity = applicant.age + termYears;
    if (ageAtMaturity > product.AgeMaxAtMaturity) {
      return { ineligible: true, reason: `Your age at the final installment (${ageAtMaturity}) would exceed this product's limit of ${product.AgeMaxAtMaturity}.`, shortReason: '❌ Exceeds Age Limit' };
    }
  }

  if (product.MinEmploymentMonths > 0 && applicant.employmentMonths != null && applicant.employmentMonths < product.MinEmploymentMonths) {
    return { ineligible: true, reason: `Requires at least ${product.MinEmploymentMonths} months in current employment.`, shortReason: '❌ Insufficient Employment Tenure' };
  }

  const qualifyingIncome = computeQualifyingIncome(applicant, product);
  if (product.MinNetMonthlyIncome > 0 && qualifyingIncome < product.MinNetMonthlyIncome) {
    return { ineligible: true, reason: `Requires minimum net monthly income of LKR ${product.MinNetMonthlyIncome.toLocaleString()}.`, shortReason: '❌ Below Minimum Income' };
  }

  const dtiPct = product.DtiOverride ?? applicant.sectorDtiRates[applicant.sector] ?? 60;
  const emiCapacity = Math.max(
    (qualifyingIncome * (dtiPct / 100)) - (applicant.settleExistingLoans ? 0 : (applicant.existingObligations || 0)),
    0
  );

  const rate = Math.max(product.Rate, 1);
  // MasterInterestRateTypes represents whether the rate itself is Fixed or
  // Variable (per explicit business requirement) — a separate concept from
  // the amortization method used to compute the EMI. Every product uses
  // standard reducing-balance calculations by default; this is deliberately
  // NOT read from product.InterestRateType, since that field no longer (and
  // was never intended to) carry this meaning. The flat-rate formula
  // (calculateEmiFlat / emiFromPrincipalFlat) is kept working below, not
  // deleted, in case a genuine flat-rate product ever needs a real way to opt
  // in later — that would need its own explicit field on LoanProducts, not
  // this one.
  const isFlatRate = false;

  // Computes every rate-dependent figure (max loan, EMI, total cost, etc.) for
  // one specific rate — called once per rate this product actually offers
  // (Fixed and/or Variable), since maxLoan/EMI/docCharge/netCashInHand all
  // depend on which rate is used, not just legalFee (applicant-level only,
  // computed once and shared) or anything above this point in the function
  // (eligibility gates, qualifying income, DTI, EMI capacity — none of that
  // varies by rate type).
  let belowMinInfo = null;   // set by computeRateScenario() when a scenario fails ONLY the minimum-loan-size gate
  function computeRateScenario(scenarioRate) {
    const r = Math.max(scenarioRate, 1);
    let scenarioMaxLoan = isFlatRate
      ? maxLoanFromEmiFlatCapacity(emiCapacity, r, termMonths)
      : maxLoanFromEmiCapacity(emiCapacity, r, termMonths);

    let scenarioCappedByAsset = false;
    if (assetCap && scenarioMaxLoan > assetCap.cap) {
      scenarioMaxLoan = assetCap.cap;
      scenarioCappedByAsset = true;
    }
    scenarioMaxLoan = Math.max(scenarioMaxLoan, 0);

    const rawMaxLoan = scenarioMaxLoan;
    if (roundingStep > 0) {
      scenarioMaxLoan = Math.floor(scenarioMaxLoan / roundingStep) * roundingStep;
    }
    if (scenarioMaxLoan <= 0 && rawMaxLoan > 0) return null; // rounds to nothing — this rate isn't viable
    if (product.LoanAmountMin && scenarioMaxLoan < product.LoanAmountMin) {
      // The applicant DOES have borrowing capacity here, just less than this product's minimum loan
      // size. Remember the best such figure so that, if no rate scenario survives, the bank is reported
      // as "Below Minimum Loan Size" with the numbers -- not as a generic repayment-capacity failure.
      // (A capacity of 0 is a different problem and stays a capacity failure.)
      if (scenarioMaxLoan > 0 && (!belowMinInfo || scenarioMaxLoan > belowMinInfo.maxAtTerm)) {
        belowMinInfo = { minLoan: Number(product.LoanAmountMin), maxAtTerm: Math.round(scenarioMaxLoan), cappedByAsset: scenarioCappedByAsset };
      }
      return null;
    }
    if (scenarioMaxLoan <= 0) return null;

    const scenarioUncappedMaxLoan = scenarioMaxLoan;
    if (product.LoanAmountMax && scenarioMaxLoan > product.LoanAmountMax) {
      scenarioMaxLoan = product.LoanAmountMax;
    }
    const scenarioEmi = isFlatRate ? calculateEmiFlat(scenarioMaxLoan, r, termMonths) : calculateEmi(scenarioMaxLoan, r, termMonths);
    const scenarioDocCharge = calculateDocCharge(product.DocChargeBasis, product.DocChargeValue, scenarioMaxLoan, product.DocChargeMin, product.DocChargeMax);
    const scenarioTotalRepayment = scenarioEmi * termMonths;
    const scenarioTotalInterest = scenarioTotalRepayment - scenarioMaxLoan;
    const scenarioTotalCostOfCredit = scenarioTotalInterest + scenarioDocCharge;
    const scenarioNetCashInHand = applicant.settleExistingLoans ? (scenarioMaxLoan - Number(applicant.existingLoanBalance || 0)) : null;

    return {
      rate: scenarioRate,
      maxLoan: Math.round(scenarioMaxLoan),
      uncappedMaxLoan: Math.round(scenarioUncappedMaxLoan),
      emi: Math.round(scenarioEmi),
      totalCostOfCredit: Math.round(scenarioTotalCostOfCredit),
      docCharge: Math.round(scenarioDocCharge),
      totalInterest: Math.round(scenarioTotalInterest),
      cappedByAsset: scenarioCappedByAsset,
      netCashInHand: scenarioNetCashInHand != null ? Math.round(scenarioNetCashInHand) : null,
    };
  }

  const roundingStep = Number(applicant.loanRoundingStep || 0);
  const assetCap = getAssetCap(applicant);
  const legalFee = getLegalFee(applicant);

  // Tier-resolved rates, given this specific requested termMonths — replaces
  // the old direct product.FixedRate/product.VariableRate reads. Each resolves
  // independently (a product's Fixed and Variable tiers are unrelated ranges),
  // and either can come back null if that rate type isn't offered at all, or
  // isn't offered at this specific term (a genuine gap in configured tiers) —
  // both cases correctly fall through to computeRateScenario() never being
  // called for that rate type, exactly like "this product doesn't offer this
  // rate" already worked before tiers existed.
  // The benchmark (Weekly/Monthly/6-Month/Annual AWPLR) this product's margin tiers float on -- the product's own
  // choice, or the default benchmark when it has none. An unusable benchmark makes resolveTierRate() return null
  // for margin tiers, so such a product simply offers no variable rate (it never prices as "0 + margin").
  const benchmark = resolveBenchmark(product, systemSettings?._benchmarks);
  const resolvedFixed = resolveTierRate(product, termYears, 'fixed', benchmark);
  const resolvedVariable = resolveTierRate(product, termYears, 'variable', benchmark);

  const fixedScenario = resolvedFixed ? computeRateScenario(resolvedFixed.rate) : null;
  const variableScenario = resolvedVariable ? computeRateScenario(resolvedVariable.rate) : null;
  // Which benchmark priced each scenario (null for a flat rate), so the UI/PDF can say "6-Month AWPLR 10.34% + 2.5%".
  if (fixedScenario) fixedScenario.benchmark = resolvedFixed.benchmark;
  if (variableScenario) variableScenario.benchmark = resolvedVariable.benchmark;

  // No rate at all for this term is a pricing gap, not an income problem -- say so instead of blaming the applicant.
  if (!resolvedFixed && !resolvedVariable) {
    const hasAnyTier = (product.interestRateTiers || []).length > 0;
    return hasAnyTier
      ? {
        ineligible: true,
        reason: `This product has no published interest rate for a ${termYears}-year term.`,
        shortReason: '❌ No Rate For This Term',
        exclusionCategory: 'tenure',
      }
      : { ineligible: true, reason: 'This product has no interest rate configured yet.', shortReason: '❌ Rate Not Available' };
  }

  if (!fixedScenario && !variableScenario) {
    if (belowMinInfo) {
      const lkr = (n) => 'LKR ' + Math.round(n).toLocaleString('en-US');
      const term = `${termYears} yr (${termMonths} months)`;   // same wording as the Step 4 tenure slider
      return {
        ineligible: true,
        reason: `${bank.Name}'s minimum loan for this product is ${lkr(belowMinInfo.minLoan)}; at ${term} you qualify for up to ${lkr(belowMinInfo.maxAtTerm)}.`
          + (belowMinInfo.cappedByAsset ? ' Your qualifying amount is limited by the asset value / down payment, so a longer tenure will not change this.' : ' A longer tenure can raise what you qualify for.'),
        shortReason: '❌ Below Minimum Loan Size',
        // Not 'amountMin' (that one means "above your REQUESTED amount" and tells the applicant to raise the slider).
        // Here the limit is their own capacity at this term, so the hint is a longer tenure. If an asset cap is the cause,
        // 'assetMin' carries no tenure hint (a longer tenure would not help).
        exclusionCategory: belowMinInfo.cappedByAsset ? 'assetMin' : 'capacityMin',
        minLoanAmount: belowMinInfo.minLoan,
        maxLoanAtTerm: belowMinInfo.maxAtTerm,
      };
    }
    return { ineligible: true, reason: 'Your income does not currently support a loan under this product.', shortReason: '❌ Insufficient Repayment Capacity' };
  }

  // "Best" = lowest total cost of credit — the applicant's genuinely cheapest
  // real option between the two, used both as this product's default/primary
  // display figures (for anything not yet updated to read rateOptions
  // directly) and as the basis for cross-bank ranking under "All Rates".
  const bestScenario = !fixedScenario ? variableScenario
    : !variableScenario ? fixedScenario
    : (fixedScenario.totalCostOfCredit <= variableScenario.totalCostOfCredit ? fixedScenario : variableScenario);

  const maxLoan = bestScenario.maxLoan;
  const uncappedMaxLoan = bestScenario.uncappedMaxLoan;
  const emi = bestScenario.emi;
  const totalCostOfCredit = bestScenario.totalCostOfCredit;
  const docCharge = bestScenario.docCharge;
  const totalInterest = bestScenario.totalInterest;
  const cappedByAsset = bestScenario.cappedByAsset;
  const netCashInHand = bestScenario.netCashInHand;

  const result = {
    ineligible: false,
    bankId: bank.BankId,
    bankName: bank.Name,
    bankType: bank.BankTypeCode,
    bankLogoUrl: bank.LogoUrl,
    // Read by the unlock gate (middleware/unlockGate.js) so sponsored banks --
    // a paid "Featured Partner" placement the frontend deliberately renders
    // outside the ranked comparison -- are never masked behind the signup wall.
    bankSponsored: !!bank.Sponsored,
    productId: product.ProductId,
    productName: product.Name,
    // Lets the applicant UI recognise a scheme family (e.g. 'professional') and add the applicant's own occupation to its
    // displayed title. Display only: nothing in the engine reads it.
    productCode: product.ProductCode || null,
    isPreferredEmployer: !!employerApprovedOnThisList,
    guarantorRequired: product.GuarantorRequired,
    collateralRequired: product.CollateralRequired,
    salaryCreditRequired: !!product.SalaryCreditRequired,
    insuranceRequired: product.InsuranceRequired || 'none',
    // Servicing terms exactly as the bank's product is configured, for the Compare table and the PDF report. null means
    // "the bank has not published this" (the synthesized general facility has no product row), NOT zero / no / allowed:
    // the UI shows "Not specified" rather than inventing a policy.
    earlySettlementAllowed: product.EarlySettlementAllowed == null ? null : !!product.EarlySettlementAllowed,
    earlySettlementChargePct: product.EarlySettlementChargePct == null ? null : Number(product.EarlySettlementChargePct),
    latePaymentPenaltyPct: product.LatePaymentPenaltyPct == null ? null : Number(product.LatePaymentPenaltyPct),
    gracePeriodDays: product.GracePeriodDays == null ? null : Number(product.GracePeriodDays),
    processingDays: product.ProcessingDays == null ? null : Number(product.ProcessingDays),
    // Minimum months in the current job the product requires (0 / null = no requirement); shown in the PDF report.
    minEmploymentMonths: product.MinEmploymentMonths == null ? null : Number(product.MinEmploymentMonths),
    maxLoan,
    uncappedMaxLoan,
    // The exact monthly income this offer was sized on (product weights, sector policy, joint
    // income and deductions all applied) -- the PDF report prints THIS, never a client recompute.
    qualifyingIncome: Math.round(qualifyingIncome),
    rate: bestScenario.rate,
    // The benchmark behind the headline rate, or all null when the headline rate is a flat/fixed one.
    benchmarkCode: bestScenario.benchmark ? bestScenario.benchmark.code : null,
    benchmarkLabel: bestScenario.benchmark ? bestScenario.benchmark.label : null,
    benchmarkRate: bestScenario.benchmark ? bestScenario.benchmark.rate : null,
    benchmarkMargin: bestScenario.benchmark ? bestScenario.benchmark.margin : null,
    asOfDate: bestScenario.benchmark ? bestScenario.benchmark.asOfDate : null,
    isFlatRate,
    emi,
    totalCostOfCredit,
    docCharge,
    legalFee: Math.round(legalFee),
    totalInterest,
    termMonths,
    schemeApplied,
    promotional: product.Status === 'promotional',
    cappedByAsset,
    downPayment: assetCap ? Math.round(assetCap.downPayment) : 0,
    netCashInHand,
    remarks: product.remarks || [],
    ratesEffectiveDate: product.RatesEffectiveDate || null,
    eligibleSector: product.EligibleSectorCode || 'all',
    // Exposed so the front-end can hard-filter against the applicant's
    // requested Step 5 amount slider value — that slider is purely
    // client-side (deliberately, to avoid a fresh API call on every drag),
    // so evaluateProduct() has no visibility into it and can't enforce this
    // itself; this field is what makes that filter possible downstream.
    loanAmountMin: product.LoanAmountMin || 0,
    loanAmountMax: product.LoanAmountMax || null,
    // The product's documentation-charge rule, so the front-end can price the fee on the amount the applicant actually
    // asked for (docCharge above is for maxLoan, which overstates a percentage fee whenever they ask for less).
    docChargeRule: {
      basis: product.DocChargeBasis || 'percent',
      value: product.DocChargeValue == null ? 0 : Number(product.DocChargeValue),
      min: product.DocChargeMin == null ? null : Number(product.DocChargeMin),
      max: product.DocChargeMax == null ? null : Number(product.DocChargeMax),
    },
    // Both scenarios this product actually offers, independent of which one
    // is currently shown as the primary/best figures above — the front-end's
    // Step 5 rate-type filter switches between these without a fresh API call,
    // since both are already computed and present on every result. A rate
    // type the product doesn't offer at all is null, not a fabricated one —
    // the front-end must treat null as "not offered", never as zero.
    rateOptions: { fixed: fixedScenario, variable: variableScenario },
  };
  // Diagnostic only — the mapping logic above (LEFT JOIN in productRepository.js's
  // PRODUCT_SELECT -> product.EligibleSectorCode -> here) is correct on direct
  // inspection: a NULL EligibleSectorId always produces NULL EligibleSectorCode via
  // the LEFT JOIN, and NULL/undefined always falls back to 'all' above. If a
  // product's badge is still showing an unexpected sector, this line shows exactly
  // what value was actually read from the database for it, rather than guessing.
  console.log(`[eligibility] "${product.Name}" (ProductId ${product.ProductId ?? 'general facility'}): EligibleSectorCode from DB = ${JSON.stringify(product.EligibleSectorCode)} -> eligibleSector returned = "${result.eligibleSector}"`);
  return result;
}

/** Synthesizes the always-available "general" facility for a bank, alongside
 * its real named products for this category — mirrors getBankProducts()'s
 * base-facility synthesis. In dual-scheme mode the general facility is
 * deliberately unrestricted by occupation (targetOccupations: []), since
 * offering a same-bank fallback alongside the Professional Scheme is the
 * whole point of dual-scheme mode. */
function buildGeneralFacility(bank, applicant, dualSchemeMode, loanLabel) {
  return {
    ProductId: null,
    BankId: bank.BankId,
    Name: `Standard ${loanLabel}`,
    Category: applicant.loanCategory,
    // Not a real LoanProducts row, so it has no product-level RatesEffectiveDate
    // of its own — falls back to the bank's, which now exists specifically for
    // this case (see the SQL migration's comment on why Banks.RatesEffectiveDate
    // was kept rather than dropped).
    RatesEffectiveDate: bank.RatesEffectiveDate,
    Status: 'active',
    Rate: bank.BaseRate,
    InterestRateType: 'reducing_balance',
    OtIncluded: true, OtPct: 100,
    OtherIncomeIncluded: true, OtherIncomePct: 0,
    DtiOverride: null, MinNetMonthlyIncome: 0,
    EligibleSectorCode: null,
    AgeMin: null, AgeMaxAtMaturity: null, MinEmploymentMonths: 0,
    MaxTermYears: null, // falls back to bank.maxTermYearsByCategory
    CompaniesListRequired: false, CompaniesListId: null,
    LoanAmountMin: 0, LoanAmountMax: null,
    DocChargeBasis: 'percent', DocChargeValue: bank.DocChargePct, DocChargeMin: bank.DocChargeMin, DocChargeMax: bank.DocChargeCap,
    BalloonAllowed: 'na', BalloonPct: 0,
    // Synthesized at runtime, not a real DB row — needs an explicit guarantor
    // requirement so it doesn't silently default to "no" and incorrectly pass
    // a "No Guarantors Required" filter regardless of the bank's real policy.
    GuarantorRequired: '1', CollateralRequired: 'none', InsuranceRequired: 'none',
    SalaryCreditRequired: false, CommonLoan: false,
    TargetGender: 'all',
    // Always unrestricted — this schema has no bank-level occupation-restriction
    // concept (only products carry targetOccupations), unlike the client's original
    // engine which had a legacy bank.targetOccupation fallback for un-migrated
    // banks. Every bank in this system already has real product data, so that
    // fallback path never applies here. dualSchemeMode is still accepted as a
    // parameter for clarity at call sites, even though it doesn't change this value.
    targetOccupations: [],
    remarks: bank.remarks || [],
  };
}

/**
 * Main entry point. Dual-scheme mode (Personal Loan + an applicant whose
 * occupation is flagged IsSpecialScheme) evaluates BOTH the general facility
 * AND every matching named product side-by-side for each bank, exactly
 * matching the client's dual-scheme behavior — someone who can't find a
 * same-profession guarantor still sees a real fallback from the same bank.
 */
async function evaluateEligibility(applicant) {
  const [candidates, systemSettingsRaw, sectorDtiRates, sectorOccupationIncomePolicies, dualEligible, allBanksSummary, benchmarkRows] = await Promise.all([
    productRepository.getEligibilityCandidates(applicant.loanCategory),
    masterDataRepository.getSystemSettings(),
    masterDataRepository.getSectorDtiRates(),
    masterDataRepository.getSectorOccupationIncomePolicies(),
    isEligibleProfession(applicant),
    bankRepository.getAllBanks(),
    masterDataRepository.getBenchmarkRates(),
  ]);
  // Benchmarks travel with the settings object so evaluateProduct() stays a function of its arguments.
  const systemSettings = {
    ...systemSettingsRaw,
    _benchmarks: { byCode: new Map(benchmarkRows.map((b) => [b.Code, b])), defaultCode: systemSettingsRaw.DefaultBenchmarkCode || 'MONTHLY' },
  };

  const loanCategories = await masterDataRepository.getLoanCategories();
  const loanLabel = (loanCategories.find((c) => c.Code === applicant.loanCategory) || {}).Label || 'Loan';
  const dualSchemeMode = applicant.loanCategory === 'personal' && dualEligible;

  const enrichedApplicant = {
    ...applicant,
    systemSettings,
    sectorDtiRates,
    loanRoundingStep: systemSettings.LoanRoundingStep,
    // Fail-closed lookup on the (sector, occupation) pair — the Sectors admin
    // page now governs this per-occupation, replacing the old sector-only
    // SectorIncomePolicies table entirely. A pair with no configured row
    // (an occupation added after its sector was already set up, or an
    // applicant with no occupation selected yet) resolves to fully
    // disallowed here, not permissive.
    sectorIncomePolicy: (sectorOccupationIncomePolicies[applicant.sector] || {})[applicant.occupation] || { otAllowed: false, otherIncomeAllowed: false },
  };

  const bankIds = [...new Set([...candidates.map((p) => p.BankId), ...allBanksSummary.map((b) => b.BankId)])];
  const banks = await Promise.all(bankIds.map((id) => bankRepository.getBankById(id)));
  const bankById = new Map(banks.filter(Boolean).map((b) => [b.BankId, b]));

  const productsByBank = new Map();
  for (const p of candidates) {
    if (!productsByBank.has(p.BankId)) productsByBank.set(p.BankId, []);
    productsByBank.get(p.BankId).push(p);
  }

  const results = [];
  for (const bankSummary of allBanksSummary) {
    const bank = bankById.get(bankSummary.BankId);
    if (!bank || !bank.Active) continue;

    const dbProducts = (productsByBank.get(bank.BankId) || []).filter((p) => p.Status !== 'suspended');

    // The synthesized general facility exists as a safety net for banks whose ONLY
    // products are niche/restricted (e.g. a bank offering just a Doctor Loan, with
    // nothing for a general applicant to see at all). It must NOT be added when a
    // real, unrestricted product already exists for this category — that real
    // product already fills the "general facility" role, at its own actually-
    // configured rate, so adding the synthesized one on top would show the same
    // applicant two cards for what is functionally the same offer, one of them at
    // the wrong (bank base) rate instead of the real product's rate.
    const hasUnrestrictedProduct = dbProducts.some((p) =>
      p.CommonLoan === true ||
      ((p.targetOccupations || []).length === 0 && !p.EligibleSectorCode && p.TargetGender === 'all')
    );
    const productList = hasUnrestrictedProduct
      ? dbProducts
      : [buildGeneralFacility(bank, enrichedApplicant, dualSchemeMode, loanLabel), ...dbProducts];

    for (const product of productList) {
      let employerApproved = false;
      if (product.CompaniesListRequired && product.CompaniesListId && applicant.employerName) {
        employerApproved = await companyListRepository.isCompanyOnList(product.CompaniesListId, applicant.employerName);
      }
      const evaluation = await evaluateProduct(product, bank, enrichedApplicant, employerApproved, systemSettings);
      results.push({ ...evaluation, bankId: bank.BankId, bankName: bank.Name, productName: product.Name });
    }
  }

  const eligible = results.filter((r) => !r.ineligible).sort((a, b) => a.totalCostOfCredit - b.totalCostOfCredit);
  const ineligible = results.filter((r) => r.ineligible);

  return { eligible, ineligible };
}

module.exports = {
  calculateDocCharge, evaluateEligibility, resolveBenchmark, resolveTierRate, calculateEmi, maxLoanFromEmiCapacity, calculateEmiFlat, maxLoanFromEmiFlatCapacity, computeQualifyingIncome };
