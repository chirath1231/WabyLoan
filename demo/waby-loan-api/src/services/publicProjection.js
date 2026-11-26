/**
 * src/services/publicProjection.js
 *
 * What an ANONYMOUS visitor (an applicant) is allowed to read from the reference-data endpoints. Each function is an
 * allow-list: a column added to the database later stays private until it is listed here on purpose. Signed-in admin /
 * editor requests bypass these and get the full rows, because the Admin Console edits them.
 *
 * Deliberately NOT public: audit columns (CreatedAt/By, UpdatedAt/By, IsDeleted), underwriting internals (DTI override, OT /
 * other-income percentages and averaging, minimum income, approved-employer list ids, benchmark wiring, interest tiers,
 * servicing terms -- the applicant gets the terms that apply to THEM inside the eligibility result), the bank-level fallback
 * rate and doc-charge defaults, and every id that only means something inside the database.
 * BankId / ProductId stay: they are the public handles an offer is identified by (they are in every eligibility result).
 */
const pick = (row, keys) => {
  const out = {};
  for (const k of keys) if (row[k] !== undefined) out[k] = row[k];
  return out;
};

/** GET /banks (list). */
const BANK_LIST_KEYS = ['BankId', 'BankCode', 'Name', 'ShortName', 'BankType', 'Sponsored'];
function publicBankList(rows) {
  return (rows || []).map((r) => ({ ...pick(r, BANK_LIST_KEYS), Active: true }));
}

/** GET /banks/:id. */
const BANK_DETAIL_KEYS = [
  'BankId', 'BankCode', 'Name', 'ShortName', 'BankTypeCode', 'Sponsored', 'LogoUrl', 'WebsiteUrl', 'Email', 'Hotline',
  'Phone', 'WhatsApp', 'Address', 'BranchLocatorUrl', 'BrandColor', 'RatesEffectiveDate',
  'maxTermYearsByCategory', 'allowedSectors', 'remarks',
];
function publicBankDetail(bank) {
  if (!bank) return bank;
  // Active is always true here: an inactive bank is never served publicly (the query filters it), and the page needs the flag.
  return { ...pick(bank, BANK_DETAIL_KEYS), Active: true };
}

/** GET /banks/:id/products, GET /banks/:id/products/:productId. */
const PRODUCT_KEYS = [
  'ProductId', 'BankId', 'ProductCode', 'Name', 'Category', 'Status',
  // Which income types a product accepts and the plain-language examples the Step 3 hints show ("Night shifts, Roster OT").
  'OtIncluded', 'OtTypesAllowed', 'OtherIncomeIncluded', 'OtherIncomeTypesAllowed',
  'EligibleSectorCode', 'MaxTermYears', 'LoanAmountMin', 'LoanAmountMax',
  // Published fee schedule: the page re-prices the document charge when the applicant moves the amount slider.
  'DocChargeBasis', 'DocChargeValue', 'DocChargeMin', 'DocChargeMax', 'Currency',
  'targetOccupations', 'remarks',
];
function publicProduct(p) {
  return p ? pick(p, PRODUCT_KEYS) : p;
}

/** What the assistant may quote about a bank's PRODUCT terms (the "public terms" tool). Qualitative conditions the applicant is
 *  shown on every offer anyway; never a rate, an amount ceiling, or any underwriting internal. The guarantor code is the
 *  MasterGuarantorTerms code ('no' | '1' | '2'). */
const TERMS_KEYS = [
  'ProductId', 'Name', 'Category', 'GuarantorRequired', 'CollateralRequired', 'InsuranceRequired',
  'EarlySettlementAllowed', 'EarlySettlementChargePct', 'LatePaymentPenaltyPct', 'GracePeriodDays', 'ProcessingDays',
  'SalaryCreditRequired', 'CoApplicantAllowed', 'MinEmploymentMonths', 'AgeMin', 'AgeMaxAtMaturity',
  'DocChargeBasis', 'DocChargeValue', 'DocChargeMin', 'DocChargeMax',
];
function publicTerms(p) {
  return p ? pick(p, TERMS_KEYS) : p;
}

/** GET /master-data/settings: only what the applicant pages read. Everything else (thresholds, feature flags, default
 *  benchmark, "_meta" with who changed what and when) is for staff. */
// FeatureFlag_ChatAssistantEnabled switches the assistant widget on/off; OfficialWhatsAppNumber is the human-handoff number. Neither is
// sensitive (the number is meant to be dialled by applicants); ChatDailyCap and every other setting stay staff-only.
const PUBLIC_SETTING_KEYS = ['DefaultRetirementAge', 'PensionMaxAge', 'LoanRoundingStep', 'FeatureFlag_ChatAssistantEnabled', 'OfficialWhatsAppNumber'];
function publicSettings(settings) {
  const out = {};
  for (const k of PUBLIC_SETTING_KEYS) if (settings && settings[k] !== undefined) out[k] = settings[k];
  return out;
}

module.exports = {
  publicBankList, publicBankDetail, publicProduct, publicTerms, publicSettings,
  PUBLIC_SETTING_KEYS, BANK_LIST_KEYS, BANK_DETAIL_KEYS, PRODUCT_KEYS, TERMS_KEYS,
};
