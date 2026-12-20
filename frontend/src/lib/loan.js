/**
 * Loan-application logic shared by every screen: default answers, income totals, the request body for
 * POST /api/eligibility/evaluate, and turning the API's offers into comparable "total repayable" figures.
 *
 * The backend decides eligibility and each bank's maximum loan, rate and fees. The only maths done here is
 * re-pricing an offer at the amount the applicant actually asked for (min of that and the bank's maximum), so
 * every offer is compared on the same principal — the same thing the original single-page app did client-side.
 */

export const LOAN_TYPE_META = {
  personal: { short: 'Personal', icon: 'personal' },
  housing: { short: 'Home', icon: 'home' },
  vehicle: { short: 'Vehicle', icon: 'vehicle' },
  education: { short: 'Education', icon: 'education' },
  business: { short: 'Business', icon: 'business' },
  pension: { short: 'Pension', icon: 'leasing' },
};
export const loanTypeShort = (code, fallback) => LOAN_TYPE_META[code]?.short || fallback || code;

export const GENDERS = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: null, label: 'Prefer not to say' },
];

/** Repayment-period choices (years) per loan type. */
export function termOptions(loanCategory) {
  if (loanCategory === 'housing') return [10, 15, 20, 25, 30];
  if (loanCategory === 'vehicle') return [3, 4, 5, 6, 7];
  return [1, 2, 3, 4, 5, 7];
}

/** Housing-only legal & valuation fee — same defaults the backend uses (1% of value, capped at LKR 150,000). */
export const LEGAL_FEE_PCT = 1;
export const LEGAL_FEE_CAP = 150000;
export const legalFeeEstimate = (propertyValue) => Math.min((Number(propertyValue) || 0) * (LEGAL_FEE_PCT / 100), LEGAL_FEE_CAP);

let nextItemId = 1;
export const newIncomeItem = (label, amount, type, extra = {}) => ({ id: nextItemId++, label, amount: Number(amount) || 0, type, checked: true, fixed: false, ...extra });

export function defaultApplication() {
  return {
    loanCategory: 'personal',
    sector: 'private',
    occupation: '',
    gender: null,
    age: 30,
    retirementAge: 60,
    employerName: '',
    employmentMonths: '',
    jointApplicant: false,
    coApplicantIncome: 0,

    incomeMode: 'manual', // 'upload' | 'manual'
    payslip: null, // { payPeriod, employeeName, designation } once a payslip is read
    incomeItems: [newIncomeItem('Basic salary', 0, 'earning', { fixed: true })],
    otMonthlyAverage: 0,
    otherIncomeMonthly: 0,

    loanAmount: 2500000, // personal / education / business / pension
    propertyValue: 15000000,
    housingDownPaymentPct: 20,
    vehicleValuation: 6000000,
    vehicleYear: new Date().getFullYear() - 3,
    vehicleDownPaymentPct: 30,
    termYears: 5,
    targetAmount: null, // results-page "Target Loan Amount" slider; null = use the amount from the loan-details step
    rateFilter: 'all', // results-page rate filter: 'all' | 'fixed' | 'variable'
    hasObligations: false,
    existingObligations: 0,
    settleExistingLoans: false,
    existingLoanBalance: 0,
  };
}

export function incomeTotals(app) {
  const items = app.incomeItems || [];
  const gross = items.filter((i) => i.type === 'earning' && i.checked).reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const deductions = items.filter((i) => i.type === 'deduction' && i.checked).reduce((s, i) => s + (Number(i.amount) || 0), 0);
  return { gross, deductions, net: gross - deductions };
}

/** Years the applicant can still borrow for before retirement. */
export const yearsToRetirement = (app) => Math.max((Number(app.retirementAge) || 60) - (Number(app.age) || 0), 0);

/** The amount the applicant needs, from the asset value for home/vehicle loans. */
export function requestedAmount(app) {
  if (Number(app.targetAmount) > 0) return Number(app.targetAmount);
  return stepAmount(app);
}

/** The amount from the loan-details step (before any results-page slider override). */
export function stepAmount(app) {
  if (app.loanCategory === 'housing') return Math.round((Number(app.propertyValue) || 0) * (1 - app.housingDownPaymentPct / 100));
  if (app.loanCategory === 'vehicle') return Math.round((Number(app.vehicleValuation) || 0) * (1 - app.vehicleDownPaymentPct / 100));
  return Number(app.loanAmount) || 0;
}

export function buildEvaluateBody(app) {
  const totals = incomeTotals(app);
  const housing = app.loanCategory === 'housing';
  const vehicle = app.loanCategory === 'vehicle';
  return {
    loanCategory: app.loanCategory,
    sector: app.sector,
    occupation: app.occupation,
    gender: app.gender || null,
    age: Number(app.age) || null,
    retirementAge: Number(app.retirementAge) || null,
    termYears: Number(app.termYears) || 5,
    baseIncome: totals.gross,
    fixedDeductions: totals.deductions,
    otMonthlyAverage: Number(app.otMonthlyAverage) || 0,
    otherIncomeMonthly: Number(app.otherIncomeMonthly) || 0,
    existingObligations: app.hasObligations && !app.settleExistingLoans ? Number(app.existingObligations) || 0 : 0,
    settleExistingLoans: app.hasObligations && !!app.settleExistingLoans,
    existingLoanBalance: app.hasObligations && app.settleExistingLoans ? Number(app.existingLoanBalance) || 0 : 0,
    jointApplicant: housing && !!app.jointApplicant,
    coApplicantIncome: housing && app.jointApplicant ? Number(app.coApplicantIncome) || 0 : 0,
    propertyValue: housing ? Number(app.propertyValue) || null : null,
    housingDownPaymentPct: housing ? app.housingDownPaymentPct : null,
    legalFeePct: housing ? LEGAL_FEE_PCT : null,
    legalFeeCap: housing ? LEGAL_FEE_CAP : null,
    vehicleValuation: vehicle ? Number(app.vehicleValuation) || null : null,
    vehicleYear: vehicle ? Number(app.vehicleYear) || null : null,
    vehicleDownPaymentPct: vehicle ? app.vehicleDownPaymentPct : null,
    employmentMonths: app.employmentMonths === '' ? null : Number(app.employmentMonths),
    employerName: app.employerName || null,
  };
}

/** Lead-profile context the unlock endpoints accept (whitelisted server-side). */
export const leadProfile = (app) => ({ loanCategory: app.loanCategory, sector: app.sector, occupation: app.occupation });

export function monthlyPayment(principal, annualRatePct, months, flat) {
  if (principal <= 0 || months <= 0) return 0;
  if (flat) return (principal * (1 + (annualRatePct / 100) * (months / 12))) / months;
  const r = annualRatePct / 100 / 12;
  if (r === 0) return principal / months;
  const f = Math.pow(1 + r, months);
  return (principal * r * f) / (f - 1);
}

/**
 * Turns the API's eligible list into display offers priced at the requested amount and ranked by total repayable.
 * Locked teasers (the unlock gate hides everything beyond the free offers) are returned separately.
 */
export function shapeOffers(eligible, app, rateFilter = 'all') {
  const want = requestedAmount(app);
  const offers = [];
  const locked = [];
  const tooSmall = [];   // eligible, but the amount asked for is below the product's minimum loan
  const noRateType = []; // eligible, but the product doesn't offer the rate type the filter asks for
  for (const raw of eligible || []) {
    if (raw.locked) { locked.push(raw); continue; }
    const o = withRateScenario(raw, rateFilter);
    if (!o) {
      noRateType.push({ ...raw, ineligible: true, reason: `This product doesn't offer a ${rateFilter} rate.` });
      continue;
    }
    const minLoan = Number(o.loanAmountMin) || 0;
    if (want > 0 && minLoan > 0 && want < minLoan) {
      tooSmall.push({
        ...o,
        ineligible: true,
        reason: `The minimum loan for this product is ${formatAmount(minLoan)}, more than the ${formatAmount(want)} you asked for.`,
        shortReason: '❌ Below Minimum Loan Size',
      });
      continue;
    }
    const principal = want > 0 ? Math.min(want, o.maxLoan) : o.maxLoan;
    const months = o.termMonths || (Number(app.termYears) || 5) * 12;
    const emi = monthlyPayment(principal, o.rate, months, o.isFlatRate);
    const interest = emi * months - principal;
    const docCharge = docChargeFor(o, principal);
    const fees = docCharge + (Number(o.legalFee) || 0);
    offers.push({
      ...o,
      key: `${o.bankId}-${o.productId ?? 'general'}-${o.productName}`,
      principal: Math.round(principal),
      docCharge: Math.round(docCharge),
      months,
      monthlyEmi: Math.round(emi),
      interest: Math.round(interest),
      fees: Math.round(fees),
      totalRepayable: Math.round(principal + interest + fees),
      partial: want > 0 && o.maxLoan < want,
      rateType: displayedRateType(raw, rateFilter) || (o.isFlatRate ? 'flat' : null),
      alsoAvailable: alsoAvailable(raw, rateFilter),
    });
  }
  // Offers that cover the full amount come first; within each group, cheapest total first.
  offers.sort((a, b) => (a.partial - b.partial) || (a.totalRepayable - b.totalRepayable));
  return { offers, locked, tooSmall, noRateType };
}

/** The offer as priced by the scenario the rate filter asks for: 'all' keeps the product's own best (cheapest) scenario,
 * which is what the top-level fields already are; 'fixed' / 'variable' switch to that scenario, or null when the product
 * doesn't offer it (it is then left out of the filtered view rather than shown with the other type's numbers). */
function withRateScenario(o, filter) {
  if (filter !== 'fixed' && filter !== 'variable') return o;
  const s = o.rateOptions?.[filter];
  if (!s) return null;
  const b = s.benchmark || null;
  return {
    ...o,
    rate: s.rate,
    maxLoan: s.maxLoan,
    uncappedMaxLoan: s.uncappedMaxLoan ?? o.uncappedMaxLoan,
    docCharge: s.docCharge,
    netCashInHand: s.netCashInHand ?? o.netCashInHand,
    benchmarkLabel: b ? b.label : null,
    benchmarkRate: b ? b.rate : null,
    benchmarkMargin: b ? b.margin : null,
  };
}

/** Which rate type the shown figures are, by the engine's own rule (cheapest total cost wins, a tie goes to fixed) —
 * not by comparing rate values, which would call a variable offer "fixed" whenever the two rates happen to match. */
function displayedRateType(o, filter) {
  const f = o.rateOptions?.fixed;
  const v = o.rateOptions?.variable;
  if (filter === 'fixed') return f ? 'fixed' : null;
  if (filter === 'variable') return v ? 'variable' : null;
  if (f && v) return f.totalCostOfCredit <= v.totalCostOfCredit ? 'fixed' : 'variable';
  return f ? 'fixed' : v ? 'variable' : null;
}

/** "Also available: Fixed 14.40%" — under All Rates, for a product that offers both types. */
function alsoAvailable(o, filter) {
  if (filter !== 'all') return null;
  const f = o.rateOptions?.fixed;
  const v = o.rateOptions?.variable;
  if (!f || !v) return null;
  const shownFixed = f.totalCostOfCredit <= v.totalCostOfCredit;
  return { type: shownFixed ? 'Variable' : 'Fixed', rate: Number((shownFixed ? v : f).rate) };
}

const formatAmount = (n) => `LKR ${Math.round(n).toLocaleString('en-US')}`;

/** The product's documentation charge for `principal`, using the same rule as the backend's calculateDocCharge():
 * a fixed LKR amount as-is, otherwise a percentage of the loan bounded by the product's min / max. Falls back to the
 * server's figure (computed for maxLoan) when the response has no rule. */
function docChargeFor(o, principal) {
  const rule = o.docChargeRule;
  if (!rule) return Number(o.docCharge) || 0;
  if (rule.basis === 'fixed') return Math.max(Number(rule.value) || 0, 0);
  let fee = principal * ((Number(rule.value) || 0) / 100);
  if (rule.min != null) fee = Math.max(fee, rule.min);
  if (rule.max != null) fee = Math.min(fee, rule.max);
  return fee;
}

export const SORTS = [
  { key: 'total', label: 'Total cost', fn: (a, b) => (a.partial - b.partial) || (a.totalRepayable - b.totalRepayable) },
  { key: 'emi', label: 'Monthly EMI', fn: (a, b) => a.monthlyEmi - b.monthlyEmi },
  { key: 'rate', label: 'Interest rate', fn: (a, b) => a.rate - b.rate },
];

export function documentsFor(loanCategory) {
  const base = ['NIC copy', 'Last 3 months’ salary slips', '6 months’ bank statements'];
  if (loanCategory === 'housing') return [...base, 'Property deed & valuation report'];
  if (loanCategory === 'vehicle') return [...base, 'Vehicle quotation or valuation report'];
  if (loanCategory === 'business') return ['NIC copy', 'Business registration', '12 months’ bank statements'];
  return base;
}

/** Results-page quick filters. "Professional Schemes" only appears when an offer actually has one. */
export const OFFER_FILTERS = [
  { key: 'all', label: 'All Offers', fn: () => true },
  { key: 'scheme', label: 'Professional Schemes', fn: (o) => !!o.schemeApplied, onlyIfAny: true },
  { key: 'noGuarantor', label: 'No Guarantors Required', fn: (o) => guarantorCount(o) === 0 },
];

export const RATE_FILTERS = [
  { key: 'all', label: 'All Rates' },
  { key: 'fixed', label: 'Fixed Only' },
  { key: 'variable', label: 'Variable Only' },
];

/** Guarantors the product needs: the engine sends a count ('0', '1', '2') or 'no' / 'none' / null for none. */
export function guarantorCount(o) {
  const g = o.guarantorRequired;
  if (g == null || g === '' || g === 'no' || g === 'none') return 0;
  return parseInt(g, 10) || 0;
}

/** Tenure Preference slider range (years) for the loan type. */
export function tenureRange(loanCategory, app) {
  const min = loanCategory === 'housing' ? 5 : 1;
  const top = loanCategory === 'housing' ? 30 : loanCategory === 'vehicle' ? 7 : 10;
  const retire = app ? yearsToRetirement(app) : top;
  return { min, max: Math.max(min, Math.min(top, retire || top)) };
}

/**
 * Month-by-month repayment schedule for an offer (reducing balance, or straight-line principal for a flat rate),
 * plus the same data grouped by year. The annual view is derived from the monthly one so the two never disagree.
 */
export function buildAmortization(offer) {
  const months = Math.max(0, Math.round(Number(offer.months) || 0));
  const principal = Number(offer.principal) || 0;
  const flat = !!offer.isFlatRate;
  const rm = (Number(offer.rate) || 0) / 100 / 12;
  const emi = monthlyPayment(principal, Number(offer.rate) || 0, months, flat);
  const monthly = [];
  let bal = principal;
  for (let m = 1; m <= months; m++) {
    const interest = flat ? principal * rm : bal * rm;
    let paidPrincipal = flat ? principal / months : Math.min(emi - interest, bal);
    if (m === months) paidPrincipal = bal;
    bal = Math.max(bal - paidPrincipal, 0);
    monthly.push({ month: m, interest, principal: paidPrincipal, balance: bal, payment: interest + paidPrincipal });
  }
  const yearly = [];
  for (let y = 1; y <= Math.ceil(months / 12); y++) {
    const slice = monthly.slice((y - 1) * 12, y * 12);
    yearly.push({
      year: y,
      interest: slice.reduce((a, r) => a + r.interest, 0),
      principal: slice.reduce((a, r) => a + r.principal, 0),
      payment: slice.reduce((a, r) => a + r.payment, 0),
      balance: slice[slice.length - 1].balance,
    });
  }
  return { monthly, yearly, emi };
}

/** Outstanding balance after `k` monthly payments. */
export function balanceAfter(schedule, principal, k) {
  if (k <= 0) return Number(principal) || 0;
  const row = schedule.monthly[Math.min(k, schedule.monthly.length) - 1];
  return row ? row.balance : 0;
}

/** Plain-language servicing terms, shared by the Compare table and the loan report. null from the bank = "Not specified". */
export const terms = {
  guarantors: (o) => { const n = guarantorCount(o); return n === 0 ? 'None' : `${n} guarantor${n === 1 ? '' : 's'}`; },
  earlySettlement: (o) => {
    if (o.earlySettlementAllowed == null) return 'Not specified';
    if (!o.earlySettlementAllowed) return 'Not allowed';
    const pct = Number(o.earlySettlementChargePct) || 0;
    return pct > 0 ? `Allowed (${+pct.toFixed(2)}% fee)` : 'Allowed, no fee';
  },
  processing: (o) => (o.processingDays == null ? 'Not specified' : `${o.processingDays} working day${Number(o.processingDays) === 1 ? '' : 's'}`),
  salaryCredit: (o) => (o.salaryCreditRequired ? 'Yes' : 'No'),
  latePenalty: (o) => {
    if (o.latePaymentPenaltyPct == null && o.gracePeriodDays == null) return 'Not specified';
    const pct = Number(o.latePaymentPenaltyPct) || 0;
    const days = Number(o.gracePeriodDays) || 0;
    return `${pct > 0 ? `${+pct.toFixed(2)}% p.a.` : 'No penalty'} (${days === 0 ? 'no grace period' : `${days}-day grace`})`;
  },
};
