const { query, withTransaction, NOW } = require('../config/db');

/** Compiles SQL written with readable @name markers into PostgreSQL's positional $1, $2, ... form.
 * Used only for the product INSERT/UPDATE, which bind ~50 values each -- naming them keeps the
 * column <-> value pairing reviewable. `values` is a plain object; an unknown @name throws. */
function named(text, values) {
  const list = [];
  const index = {};
  const sqlText = text.replace(/@(\w+)/g, (_, name) => {
    if (!(name in values)) throw new Error(`named(): no value supplied for @${name}`);
    if (!(name in index)) { list.push(values[name] === undefined ? null : values[name]); index[name] = list.length; }
    return `$${index[name]}`;
  });
  return [sqlText, list];
}
const { ApiError } = require('../middleware/errorHandler');

// Shared SELECT list/joins — every product read resolves its lookup codes here so
// callers get plain strings ('reducing_balance', 'vehicle', ...) instead of raw IDs.
const PRODUCT_SELECT = `
  SELECT
    p."ProductId", p."BankId", p."ProductCode", p."Name",
    lc."Code" AS "Category", ps."Code" AS "Status",
    irt."Code" AS "InterestRateType",
    p."OtIncluded", p."OtPct", p."OtAveragingMonths", p."OtTypesAllowed",
    p."OtherIncomeIncluded", p."OtherIncomePct", p."OtherIncomeTypesAllowed",
    p."DtiOverride", p."MinNetMonthlyIncome",
    sec."Code" AS "EligibleSectorCode",
    p."AgeMin", p."AgeMaxAtMaturity", p."MinEmploymentMonths",
    p."MaxTermYears", p."RepaymentPeriodMinYears", p."RepaymentPeriodMaxYears",
    p."CompaniesListRequired", p."CompaniesListId", p."LoanAmountMin", p."LoanAmountMax",
    dcb."Code" AS "DocChargeBasis", p."DocChargeValue", p."DocChargeMin", p."DocChargeMax",
    p."BalloonAllowed", p."BalloonPct",
    gt."Code" AS "GuarantorRequired", ct."Code" AS "CollateralRequired", ins."Code" AS "InsuranceRequired",
    p."EarlySettlementAllowed", p."EarlySettlementChargePct", p."LatePaymentPenaltyPct",
    p."GracePeriodDays", p."ProcessingDays", p."CribCheckRequired", p."SalaryCreditRequired",
    p."CoApplicantAllowed", p."TopUpAfterMonths",
    cur."Code" AS "Currency", p."CommonLoan", gen."Code" AS "TargetGender", p."RatesEffectiveDate",
    -- Record details for the admin console (staff-only: publicProjection.js never passes these to applicants).
    p."IsActive", p."CreatedAt", p."CreatedBy", p."UpdatedAt", p."UpdatedBy",
    -- The benchmark this product's variable (margin) tiers float on. BenchmarkRateId is NULL when the admin has not
    -- chosen one; the engine then falls back to the default benchmark. The joined value/date ride along so the engine
    -- never needs a second query per product.
    p."BenchmarkRateId", br."Code" AS "BenchmarkCode", br."Label" AS "BenchmarkLabel", br."RateValue" AS "BenchmarkRateValue",
    br."AsOfDate" AS "BenchmarkAsOfDate", br."IsActive" AS "BenchmarkIsActive", br."IsConfirmed" AS "BenchmarkIsConfirmed"
  FROM "LoanProducts" p
  JOIN "MasterLoanCategories" lc ON lc."LoanCategoryId" = p."LoanCategoryId"
  JOIN "MasterProductStatuses" ps ON ps."ProductStatusId" = p."ProductStatusId"
  JOIN "MasterInterestRateTypes" irt ON irt."InterestRateTypeId" = p."InterestRateTypeId"
  JOIN "MasterDocChargeBasis" dcb ON dcb."DocChargeBasisId" = p."DocChargeBasisId"
  JOIN "MasterGuarantorTerms" gt ON gt."GuarantorTermId" = p."GuarantorTermId"
  JOIN "MasterCollateralTypes" ct ON ct."CollateralTypeId" = p."CollateralTypeId"
  JOIN "MasterInsuranceTypes" ins ON ins."InsuranceTypeId" = p."InsuranceTypeId"
  JOIN "MasterCurrencies" cur ON cur."CurrencyId" = p."CurrencyId"
  JOIN "MasterGenders" gen ON gen."GenderId" = p."TargetGenderId"
  LEFT JOIN "MasterSectors" sec ON sec."SectorId" = p."EligibleSectorId"
  LEFT JOIN "MasterBenchmarkRates" br ON br."BenchmarkRateId" = p."BenchmarkRateId"
`;

// The only 4 real sector codes the schema recognizes as an enforced restriction —
// Sector codes are now fully admin-managed (the Sectors page) rather than a
// fixed set — resolveValidSectorCode() below queries MasterSectors directly so
// a newly-created sector is immediately usable as a product's eligible sector
// without a code change here.
async function resolveValidSectorCode(transaction, code) {
  if (!code) return null;
  const result = await transaction.query(`
    SELECT "Code" FROM "MasterSectors" WHERE "Code" = $1 AND "IsDeleted" = FALSE
  `, [code]);
  return result.rows.length ? code : null;
}

/** Attaches TargetOccupations (array of codes) and Remarks (array of strings) to each
 * product in `products`, mutating and returning the same array. An empty
 * targetOccupations array means "open to all occupations" — never assume [] means
 * "targets nobody". */
async function attachChildCollections(products) {
  if (products.length === 0) return products;
  // One array parameter ($1 = int[]) instead of an inlined IN() list.
  const ids = products.map((p) => p.ProductId);

  const [occRows, remarkRows, tierRows] = await Promise.all([
    query(`
      SELECT pto."ProductId", o."Code" AS "OccupationCode"
      FROM "ProductTargetOccupations" pto
      JOIN "MasterOccupations" o ON o."OccupationId" = pto."OccupationId"
      WHERE pto."ProductId" = ANY($1::int[])
    `, [ids]),
    query(`
      SELECT "ProductId", "RemarkText" FROM "ProductRemarks"
      WHERE "ProductId" = ANY($1::int[]) ORDER BY "SortOrder"
    `, [ids]),
    query(`
      SELECT "ProductId", "RateTypeCode", "MinTermYears", "MaxTermYears", "FixedRateValue", "MarginOverAwplr", "FloorRate"
      FROM "ProductInterestRateTiers"
      WHERE "ProductId" = ANY($1::int[]) AND "IsActive" = TRUE
      ORDER BY "ProductId", "RateTypeCode", "MinTermYears"
    `, [ids]),
  ]);

  const occByProduct = new Map();
  for (const row of occRows.rows) {
    if (!occByProduct.has(row.ProductId)) occByProduct.set(row.ProductId, []);
    occByProduct.get(row.ProductId).push(row.OccupationCode);
  }
  const remarksByProduct = new Map();
  for (const row of remarkRows.rows) {
    if (!remarksByProduct.has(row.ProductId)) remarksByProduct.set(row.ProductId, []);
    remarksByProduct.get(row.ProductId).push(row.RemarkText);
  }
  const tiersByProduct = new Map();
  for (const row of tierRows.rows) {
    if (!tiersByProduct.has(row.ProductId)) tiersByProduct.set(row.ProductId, []);
    tiersByProduct.get(row.ProductId).push(row);
  }

  for (const product of products) {
    product.targetOccupations = occByProduct.get(product.ProductId) || [];
    product.remarks = remarksByProduct.get(product.ProductId) || [];
    // Empty array (not null/undefined) for a product with no tiers configured
    // yet — eligibilityService.js's resolveTierRate() treats an empty array as
    // "fall back to this product's flat FixedRate/VariableRate", the explicit
    // mid-migration behavior, rather than needing a separate null-check.
    product.interestRateTiers = tiersByProduct.get(product.ProductId) || [];
  }
  return products;
}

/** What an anonymous caller may see: the product must be live (IsActive, not deleted, not suspended) AND its bank must be
 *  active and not deleted. Staff reads omit this so the Admin Console still lists suspended products and inactive banks. */
const PUBLIC_PRODUCT_FILTER = `
  AND p."IsActive" = TRUE AND ps."Code" <> 'suspended'
  AND EXISTS (SELECT 1 FROM "Banks" pb WHERE pb."BankId" = p."BankId" AND pb."Active" = TRUE AND pb."IsDeleted" = FALSE)`;

async function getProductsByBank(bankId, { publicOnly = false } = {}) {
  const result = await query(`${PRODUCT_SELECT} WHERE p."BankId" = $1 AND p."IsDeleted" = FALSE${publicOnly ? PUBLIC_PRODUCT_FILTER : ''}`, [bankId]);
  return attachChildCollections(result.rows);
}

async function getProductById(productId, { publicOnly = false } = {}) {
  const result = await query(`${PRODUCT_SELECT} WHERE p."ProductId" = $1 AND p."IsDeleted" = FALSE${publicOnly ? PUBLIC_PRODUCT_FILTER : ''}`, [productId]);
  const products = await attachChildCollections(result.rows);
  return products[0] || null;
}

/**
 * The core query the eligibility engine runs on every calculation: every
 * active product in a given loan category, across every active bank, with
 * enough bank context (sector allow-list, base rate fallback data) to
 * evaluate without a second round-trip per bank.
 */
async function getEligibilityCandidates(categoryCode) {
  const result = await query(`
      ${PRODUCT_SELECT}
      JOIN "Banks" b ON b."BankId" = p."BankId"
      WHERE lc."Code" = $1
        AND p."IsDeleted" = FALSE AND p."IsActive" = TRUE
        AND b."Active" = TRUE AND b."IsDeleted" = FALSE
    `, [categoryCode]);
  return attachChildCollections(result.rows);
}

/** Resolves the benchmark the admin picked (by Code) to its id, inside the product's transaction.
 * Returns { provided, id }:
 *   provided=false -> the request did not mention a benchmark at all (an older client): the stored value must be left alone;
 *   provided=true, id=null -> the admin explicitly cleared it ("use the default");
 *   an unknown code is a 400 rather than a silent NULL, so a typo can never quietly change which rate a product floats on. */
async function resolveBenchmarkRateId(transaction, code) {
  if (code === undefined) return { provided: false, id: null };
  if (code === null || code === '') return { provided: true, id: null };
  const result = await transaction.query(`SELECT "BenchmarkRateId" FROM "MasterBenchmarkRates" WHERE "Code" = $1`, [String(code)]);
  if (!result.rows.length) throw new ApiError(400, `Unknown benchmark rate "${code}".`);
  return { provided: true, id: result.rows[0].BenchmarkRateId };
}

/** Returns every LoanProducts column value (all 44 fields) keyed by its @name in the
 * INSERT/UPDATE below — shared between createProduct and updateProduct so the two never
 * drift out of sync on field coverage. Every value defaults sensibly when the
 * front-end omits it, mirroring PRODUCT_DEFAULTS in waby-loan.html exactly.
 *
 * eligibleSectorId is passed in already RESOLVED to an integer (or null) by the
 * caller via resolveSectorId() below, rather than embedded here as a code string
 * for a subquery — resolving it explicitly, one step earlier, makes the actual
 * SectorId being written debuggable via a plain console.log rather than only
 * visible as a side effect buried inside the INSERT/UPDATE statement. */
function productValues(data, eligibleSectorId) {
  // Rate/FixedRate/VariableRate no longer exist on LoanProducts — a product's
  // actual pricing now lives entirely in ProductInterestRateTiers, managed
  // separately via replaceProductInterestRateTiers(). This means a product CAN
  // be created here with no rate configured yet, and given its tiers as a
  // follow-up step — unlike before, where at least one flat rate was required
  // at creation time. InterestRateTypeId is kept as a still-existing, but now
  // fully vestigial, descriptive column (it drives no calculation — see
  // eligibilityService.js) — defaulted simply, since there's no longer a
  // fixedRate value here to infer it from.
  return {
    name: data.name,
    categoryCode: data.category,
    statusCode: data.status || 'active',
    interestRateTypeCode: data.interestRateType || 'fixed',
    otIncluded: data.otIncluded !== false,
    otPct: data.otPct ?? 100,
    otAveragingMonths: data.otAveragingMonths ?? null,
    otTypesAllowed: data.otTypesAllowed ?? null,
    otherIncomeIncluded: data.otherIncomeIncluded !== false,
    otherIncomePct: data.otherIncomePct ?? 0,
    otherIncomeTypesAllowed: data.otherIncomeTypesAllowed ?? null,
    dtiOverride: data.dtiOverride ?? null,
    minNetMonthlyIncome: data.minNetMonthlyIncome ?? 0,
    eligibleSectorId: eligibleSectorId,
    ageMin: data.ageMin ?? null,
    ageMaxAtMaturity: data.ageMaxAtMaturity ?? null,
    minEmploymentMonths: data.minEmploymentMonths ?? 0,
    maxTermYears: data.maxTermYears ?? null,
    repaymentPeriodMinYears: data.repaymentPeriodMinYears ?? null,
    repaymentPeriodMaxYears: data.repaymentPeriodMaxYears ?? null,
    companiesListRequired: !!data.companiesListRequired,
    companiesListId: data.companiesListId ?? null,
    loanAmountMin: data.loanAmountMin ?? 0,
    loanAmountMax: data.loanAmountMax ?? null,
    docChargeBasisCode: data.docChargeBasis || 'percent',
    docChargeValue: data.docChargeValue ?? null,
    docChargeMin: data.docChargeBasis === 'fixed' ? null : (data.docChargeMin ?? null),   // a fixed fee has no bounds -- never store stale ones
    docChargeMax: data.docChargeBasis === 'fixed' ? null : (data.docChargeMax ?? null),
    balloonAllowed: data.balloonAllowed || 'na',
    balloonPct: data.balloonPct ?? 0,
    guarantorCode: data.guarantorRequired || 'no',
    collateralCode: data.collateralRequired || 'none',
    insuranceCode: data.insuranceRequired || 'none',
    earlySettlementAllowed: data.earlySettlementAllowed !== false,
    earlySettlementChargePct: data.earlySettlementChargePct ?? 0,
    latePaymentPenaltyPct: data.latePaymentPenaltyPct ?? 0,
    gracePeriodDays: data.gracePeriodDays ?? 0,
    processingDays: data.processingDays ?? 3,
    cribCheckRequired: data.cribCheckRequired !== false,
    salaryCreditRequired: !!data.salaryCreditRequired,
    coApplicantAllowed: data.coApplicantAllowed !== false,
    topUpAfterMonths: data.topUpAfterMonths ?? null,
    currencyCode: data.currency || 'LKR',
    commonLoan: !!data.commonLoan,
    targetGenderCode: data.targetGender || 'all',
  };
}

/** Validates that one rate-type's set of tiers (already filtered to a single
 * 'fixed' or 'variable' group by the caller) has no gaps and no overlaps —
 * every month from the lowest tier's start to the highest tier's end must be
 * covered by exactly one tier. Thrown as an ApiError so a bad admin edit
 * fails clearly at save time, rather than silently leaving some requested
 * term unresolvable (or ambiguously resolvable) at calculation time. An empty
 * array is valid — it just means this product doesn't offer that rate type. */
function validateTierContiguity(tiers, rateTypeCode) {
  if (tiers.length === 0) return;
  const sorted = [...tiers].sort((a, b) => a.minTermYears - b.minTermYears);
  for (let i = 0; i < sorted.length - 1; i++) {
    const current = sorted[i];
    const next = sorted[i + 1];
    if (next.minTermYears <= current.maxTermYears) {
      throw new ApiError(400, `Overlapping ${rateTypeCode} rate tiers: ${current.minTermYears}-${current.maxTermYears} years overlaps ${next.minTermYears}-${next.maxTermYears} years.`);
    }
    if (next.minTermYears > current.maxTermYears + 1) {
      throw new ApiError(400, `Gap in ${rateTypeCode} rate tiers between year ${current.maxTermYears} and year ${next.minTermYears} — every year in the product's term range must be covered by exactly one tier.`);
    }
  }
}

/** The date the bank's rates took effect (circular date), exactly as the admin typed it.
 * Returns { provided, value }:
 *   provided=false -> the request did not mention it (older client): create uses today, update leaves the stored value alone;
 *   provided=true, value=null -> the admin cleared it (the product then shows no "Rates effective" badge);
 *   provided=true, value='YYYY-MM-DD' -> a real calendar date between 2000-01-01 and 30 days from today.
 * Anything else is a 400, so a typo can never quietly store a wrong date. Pure function (exported for tests). */
function parseRatesEffectiveDate(input, now = new Date()) {
  if (input === undefined) return { provided: false, value: null };
  if (input === null || (typeof input === 'string' && input.trim() === '')) return { provided: true, value: null };
  const m = typeof input === 'string' ? input.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/) : null;
  const bad = () => new ApiError(400, 'Rates Effective Date must be a real date in the form YYYY-MM-DD, between 2000-01-01 and 30 days from today.');
  if (!m) throw bad();
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) throw bad();
  const limit = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + 30 * 86400000;
  if (y < 2000 || t.getTime() > limit) throw bad();
  return { provided: true, value: `${m[1]}-${m[2]}-${m[3]}` };
}

/** Replaces this product's entire ProductInterestRateTiers set to match what
 * the admin submitted — same delete-then-reinsert approach as
 * replaceProductChildCollections() above, appropriate at this scale (a
 * handful of tiers per product, per rate type). Validates contiguity
 * separately per rate type before writing anything, since a product's Fixed
 * and Variable tiers are independent ranges that don't need to align with
 * each other. `tiers` is a flat array of
 * { rateTypeCode, minTermYears, maxTermYears, fixedRateValue, marginOverAwplr, floorRate }. */
async function replaceProductInterestRateTiers(transaction, productId, tiers) {
  const fixedTiers = tiers.filter(t => t.rateTypeCode === 'fixed');
  const variableTiers = tiers.filter(t => t.rateTypeCode === 'variable');
  validateTierContiguity(fixedTiers, 'fixed');
  validateTierContiguity(variableTiers, 'variable');

  // RatesEffectiveDate is NOT touched here any more: it is the bank's circular date, typed by the admin in the product
  // editor and saved with the product (see parseRatesEffectiveDate). It used to be stamped with today's date whenever
  // the tier set changed, which recorded when the rate was KEYED IN, not when it took effect. The comparison below is
  // kept only so the audit log can say "rate tiers updated". Comparison sorts both sets identically before
  // serializing, so row order alone never registers as a change.
  const sortKey = (t) => `${t.rateTypeCode}|${t.minTermYears}`;
  const normalize = (list) => [...list].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
    .map(t => ({ rateTypeCode: t.rateTypeCode, minTermYears: t.minTermYears, maxTermYears: t.maxTermYears, fixedRateValue: t.fixedRateValue ?? null, marginOverAwplr: t.marginOverAwplr ?? null, floorRate: t.floorRate ?? null }));
  const existingTiers = await getTiersForProduct(productId, transaction);
  const existingNormalized = existingTiers.map(t => ({ rateTypeCode: t.RateTypeCode, minTermYears: t.MinTermYears, maxTermYears: t.MaxTermYears, fixedRateValue: t.FixedRateValue, marginOverAwplr: t.MarginOverAwplr, floorRate: t.FloorRate }));
  const tiersChanged = JSON.stringify(normalize(existingNormalized)) !== JSON.stringify(normalize(tiers.map(t => ({
    rateTypeCode: t.rateTypeCode, minTermYears: t.minTermYears, maxTermYears: t.maxTermYears,
    fixedRateValue: t.fixedRateValue === '' || t.fixedRateValue == null ? null : Number(t.fixedRateValue),
    marginOverAwplr: t.marginOverAwplr === '' || t.marginOverAwplr == null ? null : Number(t.marginOverAwplr),
    floorRate: t.floorRate === '' || t.floorRate == null ? null : Number(t.floorRate),
  }))));

  await transaction.query(`DELETE FROM "ProductInterestRateTiers" WHERE "ProductId" = $1`, [productId]);
  for (const tier of tiers) {
    const fixedRateValue = tier.fixedRateValue === '' || tier.fixedRateValue == null ? null : Number(tier.fixedRateValue);
    const marginOverAwplr = tier.marginOverAwplr === '' || tier.marginOverAwplr == null ? null : Number(tier.marginOverAwplr);
    const floorRate = tier.floorRate === '' || tier.floorRate == null ? null : Number(tier.floorRate);
    if (fixedRateValue == null && marginOverAwplr == null) {
      throw new ApiError(400, `Each rate tier needs either a flat rate or a margin over AWPLR (tier ${tier.minTermYears}-${tier.maxTermYears} years has neither).`);
    }
    await transaction.query(`
        INSERT INTO "ProductInterestRateTiers" ("ProductId", "RateTypeCode", "MinTermYears", "MaxTermYears", "FixedRateValue", "MarginOverAwplr", "FloorRate")
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, [productId, tier.rateTypeCode, tier.minTermYears, tier.maxTermYears, fixedRateValue, marginOverAwplr, floorRate]);
  }
  // Returned so createProduct/updateProduct's callers (the controller) can
  // give tier/rate changes their own clear mention in the audit detail,
  // rather than leaving a rate change implicit inside a generic "Edited loan
  // product" entry.
  return { tiersChanged };
}

async function getTiersForProduct(productId, transaction) {
  // `transaction` is the pg client of an open transaction, or omitted to use the shared pool.
  const result = await (transaction || { query }).query(`
      SELECT "ProductInterestRateTierId", "RateTypeCode", "MinTermYears", "MaxTermYears", "FixedRateValue", "MarginOverAwplr", "FloorRate"
      FROM "ProductInterestRateTiers"
      WHERE "ProductId" = $1 AND "IsActive" = TRUE
      ORDER BY "RateTypeCode", "MinTermYears"
    `, [productId]);
  return result.rows;
}

/** Resolves a sector code ('government', 'private', etc.) to its real SectorId,
 * or null for "All Sectors" / anything not a recognized code. Logged explicitly
 * (server-side only) so a mismatch between what the front-end sends and what's
 * actually seeded in MasterSectors.Code is immediately visible in the terminal
 * rather than silently producing a wrong or NULL EligibleSectorId. */
async function resolveSectorId(transaction, sectorCode) {
  if (!sectorCode) {
    console.log('[products] eligibleProfessionSector is "All Sectors" (or unset) — EligibleSectorId will be saved as NULL.');
    return null;
  }
  const result = await transaction.query(`SELECT "SectorId" FROM "MasterSectors" WHERE "Code" = $1`, [sectorCode]);
  const sectorId = result.rows[0]?.SectorId ?? null;
  if (sectorId === null) {
    console.warn(`[products] No MasterSectors row found for Code = "${sectorCode}" — check for a casing/whitespace mismatch between this value and what's actually seeded in the MasterSectors table. Saving EligibleSectorId as NULL.`);
  } else {
    console.log(`[products] Resolved sector code "${sectorCode}" -> SectorId ${sectorId}.`);
  }
  return sectorId;
}

/** Replaces this product's ProductTargetOccupations and ProductRemarks rows to match
 * the array the front-end sent — simplest correct way to sync a child collection
 * without diffing add/remove, and cheap enough at this scale (a handful of rows). */
async function replaceProductChildCollections(transaction, productId, data) {
  await transaction.query(`DELETE FROM "ProductTargetOccupations" WHERE "ProductId" = $1`, [productId]);
  const targetOccupations = Array.isArray(data.targetOccupation)
    ? data.targetOccupation
    : (data.targetOccupation && data.targetOccupation !== 'all' ? [data.targetOccupation] : []);
  for (const occCode of targetOccupations) {
    await transaction.query(`
        INSERT INTO "ProductTargetOccupations" ("ProductId", "OccupationId")
        VALUES ($1, (SELECT "OccupationId" FROM "MasterOccupations" WHERE "Code" = $2))
      `, [productId, occCode]);
  }

  await transaction.query(`DELETE FROM "ProductRemarks" WHERE "ProductId" = $1`, [productId]);
  const remarks = Array.isArray(data.remarks) ? data.remarks : [];
  for (let i = 0; i < remarks.length; i++) {
    await transaction.query(`INSERT INTO "ProductRemarks" ("ProductId", "RemarkText", "SortOrder") VALUES ($1, $2, $3)`, [productId, remarks[i], i + 1]);
  }
}

/** Creates a product with the FULL field set (all 44 fields), not just the 5 basic
 * ones — plus its target-occupation and remarks child rows — wrapped in a
 * transaction so a failure partway through never leaves an orphaned main row with
 * no occupations/remarks attached. */

async function createProduct(bankId, data, createdBy) {
  const ratesDate = parseRatesEffectiveDate(data.ratesEffectiveDate);   // validated before any connection / transaction is opened
  return withTransaction(async (transaction) => {
    const eligibleSectorCode = await resolveValidSectorCode(transaction, data.eligibleProfessionSector);
    console.log(`[products] createProduct: received eligibleProfessionSector = ${JSON.stringify(data.eligibleProfessionSector)}`);
    const eligibleSectorId = await resolveSectorId(transaction, eligibleSectorCode);

    const benchmark = await resolveBenchmarkRateId(transaction, data.benchmarkCode);
    const values = {
      ...productValues(data, eligibleSectorId),
      benchmarkRateId: benchmark.id,
      // Only a request that does not mention the date at all (an older client) gets today's date on CREATE; an explicit
      // empty value is stored as NULL.
      ratesEffectiveDate: ratesDate.provided ? ratesDate.value : new Date().toISOString().slice(0, 10),
      bankId,
      productCode: data.productCode,
      createdBy,
    };

    const result = await transaction.query(...named(`
      INSERT INTO "LoanProducts" (
        "BankId", "ProductCode", "Name", "LoanCategoryId", "ProductStatusId", "InterestRateTypeId",
        "OtIncluded", "OtPct", "OtAveragingMonths", "OtTypesAllowed",
        "OtherIncomeIncluded", "OtherIncomePct", "OtherIncomeTypesAllowed",
        "DtiOverride", "MinNetMonthlyIncome",
        "EligibleSectorId", "AgeMin", "AgeMaxAtMaturity", "MinEmploymentMonths",
        "MaxTermYears", "RepaymentPeriodMinYears", "RepaymentPeriodMaxYears",
        "CompaniesListRequired", "CompaniesListId", "LoanAmountMin", "LoanAmountMax",
        "DocChargeBasisId", "DocChargeValue", "DocChargeMin", "DocChargeMax",
        "BalloonAllowed", "BalloonPct",
        "GuarantorTermId", "CollateralTypeId", "InsuranceTypeId",
        "EarlySettlementAllowed", "EarlySettlementChargePct", "LatePaymentPenaltyPct", "GracePeriodDays", "ProcessingDays",
        "CribCheckRequired", "SalaryCreditRequired", "CoApplicantAllowed", "TopUpAfterMonths",
        "CurrencyId", "CommonLoan", "TargetGenderId", "RatesEffectiveDate", "BenchmarkRateId", "CreatedBy"
      )
      VALUES (
        @bankId, @productCode, @name,
        (SELECT "LoanCategoryId" FROM "MasterLoanCategories" WHERE "Code" = @categoryCode),
        (SELECT "ProductStatusId" FROM "MasterProductStatuses" WHERE "Code" = @statusCode),
        (SELECT "InterestRateTypeId" FROM "MasterInterestRateTypes" WHERE "Code" = @interestRateTypeCode),
        @otIncluded, @otPct, @otAveragingMonths, @otTypesAllowed,
        @otherIncomeIncluded, @otherIncomePct, @otherIncomeTypesAllowed,
        @dtiOverride, @minNetMonthlyIncome,
        @eligibleSectorId,
        @ageMin, @ageMaxAtMaturity, @minEmploymentMonths,
        @maxTermYears, @repaymentPeriodMinYears, @repaymentPeriodMaxYears,
        @companiesListRequired, @companiesListId, @loanAmountMin, @loanAmountMax,
        (SELECT "DocChargeBasisId" FROM "MasterDocChargeBasis" WHERE "Code" = @docChargeBasisCode),
        @docChargeValue, @docChargeMin, @docChargeMax,
        @balloonAllowed, @balloonPct,
        (SELECT "GuarantorTermId" FROM "MasterGuarantorTerms" WHERE "Code" = @guarantorCode),
        (SELECT "CollateralTypeId" FROM "MasterCollateralTypes" WHERE "Code" = @collateralCode),
        (SELECT "InsuranceTypeId" FROM "MasterInsuranceTypes" WHERE "Code" = @insuranceCode),
        @earlySettlementAllowed, @earlySettlementChargePct, @latePaymentPenaltyPct, @gracePeriodDays, @processingDays,
        @cribCheckRequired, @salaryCreditRequired, @coApplicantAllowed, @topUpAfterMonths,
        (SELECT "CurrencyId" FROM "MasterCurrencies" WHERE "Code" = @currencyCode), @commonLoan,
        (SELECT "GenderId" FROM "MasterGenders" WHERE "Code" = @targetGenderCode),
        @ratesEffectiveDate::date, @benchmarkRateId, @createdBy
      )
      RETURNING "ProductId"
    `, values));
    const productId = result.rows[0].ProductId;
    await replaceProductChildCollections(transaction, productId, data);
    await replaceProductInterestRateTiers(transaction, productId, data.interestRateTiers || []);
    return productId;
  });
}

/** Updates every field of an existing product (the full 44-field spec) plus its
 * target-occupation and remarks child rows, in one transaction. This is the
 * endpoint the admin Product Editor's "Save changes" button needs for an existing
 * product — previously only create (POST) and delete existed, so every edit to an
 * existing product 404'd.
 *
 * RatesEffectiveDate is saved exactly as the admin submitted it (data.ratesEffectiveDate): a date sets it, an empty value
 * clears it, and a request that does not mention it leaves the stored value alone. Nothing stamps it automatically.
 */
async function updateProduct(productId, data, updatedBy) {
  const ratesDate = parseRatesEffectiveDate(data.ratesEffectiveDate);   // validated before any connection / transaction is opened
  return withTransaction(async (transaction) => {
    const eligibleSectorCode = await resolveValidSectorCode(transaction, data.eligibleProfessionSector);
    console.log(`[products] updateProduct(${productId}): received eligibleProfessionSector = ${JSON.stringify(data.eligibleProfessionSector)}`);
    const eligibleSectorId = await resolveSectorId(transaction, eligibleSectorCode);

    const benchmark = await resolveBenchmarkRateId(transaction, data.benchmarkCode);
    const values = {
      ...productValues(data, eligibleSectorId),
      benchmarkProvided: benchmark.provided,
      benchmarkRateId: benchmark.id,
      ratesDateProvided: ratesDate.provided,
      ratesEffectiveDate: ratesDate.value,
      productId,
      productCode: data.productCode == null ? null : String(data.productCode),
      updatedBy,
    };

    await transaction.query(...named(`
      UPDATE "LoanProducts" SET
        -- A blank / missing code keeps the stored one (codes are unique per bank: a clash is a 409 in the controller).
        "ProductCode" = COALESCE(NULLIF(TRIM(@productCode::text), ''), "ProductCode"),
        "Name" = @name,
        "LoanCategoryId" = (SELECT "LoanCategoryId" FROM "MasterLoanCategories" WHERE "Code" = @categoryCode),
        "ProductStatusId" = (SELECT "ProductStatusId" FROM "MasterProductStatuses" WHERE "Code" = @statusCode),
        "InterestRateTypeId" = (SELECT "InterestRateTypeId" FROM "MasterInterestRateTypes" WHERE "Code" = @interestRateTypeCode),
        "OtIncluded" = @otIncluded, "OtPct" = @otPct, "OtAveragingMonths" = @otAveragingMonths, "OtTypesAllowed" = @otTypesAllowed,
        "OtherIncomeIncluded" = @otherIncomeIncluded, "OtherIncomePct" = @otherIncomePct, "OtherIncomeTypesAllowed" = @otherIncomeTypesAllowed,
        "DtiOverride" = @dtiOverride, "MinNetMonthlyIncome" = @minNetMonthlyIncome,
        "EligibleSectorId" = @eligibleSectorId,
        "AgeMin" = @ageMin, "AgeMaxAtMaturity" = @ageMaxAtMaturity, "MinEmploymentMonths" = @minEmploymentMonths,
        "MaxTermYears" = @maxTermYears,
        "RepaymentPeriodMinYears" = @repaymentPeriodMinYears, "RepaymentPeriodMaxYears" = @repaymentPeriodMaxYears,
        "CompaniesListRequired" = @companiesListRequired, "CompaniesListId" = @companiesListId,
        "LoanAmountMin" = @loanAmountMin, "LoanAmountMax" = @loanAmountMax,
        "DocChargeBasisId" = (SELECT "DocChargeBasisId" FROM "MasterDocChargeBasis" WHERE "Code" = @docChargeBasisCode),
        "DocChargeValue" = @docChargeValue, "DocChargeMin" = @docChargeMin, "DocChargeMax" = @docChargeMax,
        "BalloonAllowed" = @balloonAllowed, "BalloonPct" = @balloonPct,
        "GuarantorTermId" = (SELECT "GuarantorTermId" FROM "MasterGuarantorTerms" WHERE "Code" = @guarantorCode),
        "CollateralTypeId" = (SELECT "CollateralTypeId" FROM "MasterCollateralTypes" WHERE "Code" = @collateralCode),
        "InsuranceTypeId" = (SELECT "InsuranceTypeId" FROM "MasterInsuranceTypes" WHERE "Code" = @insuranceCode),
        "EarlySettlementAllowed" = @earlySettlementAllowed, "EarlySettlementChargePct" = @earlySettlementChargePct,
        "LatePaymentPenaltyPct" = @latePaymentPenaltyPct, "GracePeriodDays" = @gracePeriodDays, "ProcessingDays" = @processingDays,
        "CribCheckRequired" = @cribCheckRequired, "SalaryCreditRequired" = @salaryCreditRequired,
        "CoApplicantAllowed" = @coApplicantAllowed, "TopUpAfterMonths" = @topUpAfterMonths,
        "CurrencyId" = (SELECT "CurrencyId" FROM "MasterCurrencies" WHERE "Code" = @currencyCode),
        "CommonLoan" = @commonLoan,
        "TargetGenderId" = (SELECT "GenderId" FROM "MasterGenders" WHERE "Code" = @targetGenderCode),
        "BenchmarkRateId" = CASE WHEN @benchmarkProvided::boolean THEN @benchmarkRateId::int ELSE "BenchmarkRateId" END,
        "RatesEffectiveDate" = CASE WHEN @ratesDateProvided::boolean THEN @ratesEffectiveDate::date ELSE "RatesEffectiveDate" END,
        "UpdatedAt" = ${NOW}, "UpdatedBy" = @updatedBy
      WHERE "ProductId" = @productId
    `, values));
    await replaceProductChildCollections(transaction, productId, data);
    const { tiersChanged } = await replaceProductInterestRateTiers(transaction, productId, data.interestRateTiers || []);
    return { tiersChanged };
  });
}

/** Points every benchmark-linked variable product of one bank (optionally one loan category) at a CBSL benchmark.
 *
 * Scope = the bank's non-deleted products (active or not, so the choice is already right when one is switched back
 * on) that have at least one ACTIVE variable tier priced as a margin over the benchmark. Fixed-only products and
 * products whose variable tiers are flat numbers never read a benchmark, so touching them would be meaningless.
 *
 * Runs in one transaction: either every matching product moves or none does. Products already on the requested
 * benchmark are not rewritten (and not counted as updated). A benchmark that is unknown or switched off is refused;
 * a benchmark that exists but has no rate yet is allowed and reported (`benchmark.rateValue === null`) so the
 * caller can warn that those products will offer no variable rate until a rate is entered.
 *
 * `category` is { code } or { id } or null/undefined for every category. Returns
 * { bankName, benchmark:{code,label,rateValue}, inScope, matched, updated, productIds }:
 *   inScope = all non-deleted products in the bank/category, matched = those that float on a benchmark,
 *   updated = matched products whose benchmark actually changed, productIds = the updated ones. */
async function bulkApplyBenchmark(bankId, benchmarkCode, category, updatedBy) {
  return withTransaction(async (transaction) => {
    const bankRes = await transaction.query(`SELECT "BankId", "Name" FROM "Banks" WHERE "BankId" = $1 AND "IsDeleted" = FALSE`, [bankId]);
    if (!bankRes.rows.length) throw new ApiError(404, 'Bank not found.');

    const benchRes = await transaction.query(`SELECT "BenchmarkRateId", "Code", "Label", "RateValue", "IsActive" FROM "MasterBenchmarkRates" WHERE "Code" = $1`, [String(benchmarkCode)]);
    if (!benchRes.rows.length) throw new ApiError(400, `Unknown benchmark rate "${benchmarkCode}".`);
    const benchmark = benchRes.rows[0];
    if (!benchmark.IsActive) throw new ApiError(400, `${benchmark.Label} is switched off and cannot be assigned.`);

    let categoryId = null;
    if (category && (category.code || category.id != null)) {
      const catRes = await transaction.query(`SELECT "LoanCategoryId" FROM "MasterLoanCategories" WHERE ($1::citext IS NOT NULL AND "Code" = $1::citext) OR ($1::citext IS NULL AND "LoanCategoryId" = $2::int)`, [category.code ?? null, category.id ?? null]);
      if (!catRes.rows.length) throw new ApiError(400, 'Unknown loan category.');
      categoryId = catRes.rows[0].LoanCategoryId;
    }

    const scoped = await transaction.query(`
        SELECT p."ProductId", p."BenchmarkRateId",
               CASE WHEN EXISTS (
                 SELECT 1 FROM "ProductInterestRateTiers" t
                 WHERE t."ProductId" = p."ProductId" AND t."RateTypeCode" = 'variable' AND t."IsActive" = TRUE AND t."MarginOverAwplr" IS NOT NULL
               ) THEN 1 ELSE 0 END AS "FloatsOnBenchmark"
        FROM "LoanProducts" p
        WHERE p."BankId" = $1 AND p."IsDeleted" = FALSE
          AND ($2::int IS NULL OR p."LoanCategoryId" = $2::int)
      `, [bankId, categoryId]);
    const inScope = scoped.rows.length;
    const matched = scoped.rows.filter(r => r.FloatsOnBenchmark);
    const toUpdate = matched.filter(r => r.BenchmarkRateId !== benchmark.BenchmarkRateId);

    if (toUpdate.length) {
      const ids = toUpdate.map(r => Number(r.ProductId));
      await transaction.query(`UPDATE "LoanProducts" SET "BenchmarkRateId" = $1, "UpdatedAt" = ${NOW}, "UpdatedBy" = $2 WHERE "ProductId" = ANY($3::int[])`, [benchmark.BenchmarkRateId, updatedBy, ids]);
    }
    return {
      bankName: bankRes.rows[0].Name,
      benchmark: { code: benchmark.Code, label: benchmark.Label, rateValue: benchmark.RateValue === null ? null : Number(benchmark.RateValue) },
      inScope, matched: matched.length, updated: toUpdate.length,
      productIds: toUpdate.map(r => r.ProductId),
    };
  });
}

async function softDeleteProduct(productId) {
  await query(`
    UPDATE "LoanProducts" SET "IsDeleted" = TRUE, "UpdatedAt" = ${NOW} WHERE "ProductId" = $1
  `, [productId]);
}

module.exports = {
  getProductsByBank,
  getProductById,
  getEligibilityCandidates,
  createProduct,
  updateProduct,
  softDeleteProduct,
  getTiersForProduct,
  replaceProductInterestRateTiers,
  bulkApplyBenchmark,
  parseRatesEffectiveDate,
};
