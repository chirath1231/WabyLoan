const nodemailer = require('nodemailer');

// ---------------------------------------------------------------------------
// Configuration -- entirely environment-driven. With no SMTP_HOST/SMTP_FROM
// set, isConfigured() is false and the controller answers 503 cleanly rather
// than pretending to send. Nothing here is a stub that silently "succeeds".
// ---------------------------------------------------------------------------
function isConfigured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_FROM);
}

// ---------------------------------------------------------------------------
// Delivery mode -- an EXPLICIT switch, never an implicit fallback.
//   'simulated'   EMAIL_SIMULATION=true. Nothing is sent; the report is still
//                 rendered (so template bugs surface in demos) and then discarded.
//   'smtp'        SMTP_HOST + SMTP_FROM configured. Real delivery.
//   'unavailable' neither. The endpoint answers 503 rather than pretending.
//
// Simulation deliberately must be switched ON by name. If it were the default
// whenever SMTP isn't configured, forgetting to set SMTP credentials in
// production would silently turn every "email me the report" into a fake
// success -- an applicant told "sent!" about an email that never existed, with
// nothing in any log to say so. Same pattern as DEMO_OTP_ENABLED.
// ---------------------------------------------------------------------------
function simulationEnabled() {
  return process.env.EMAIL_SIMULATION === 'true';
}
if (simulationEnabled() && process.env.NODE_ENV === 'production') {
  console.warn('[email] WARNING: EMAIL_SIMULATION is true while NODE_ENV=production. Report emails are NOT being delivered, but applicants are told they were. Disable this before real use.');
}
function deliveryMode() {
  if (simulationEnabled()) return 'simulated';
  return isConfigured() ? 'smtp' : 'unavailable';
}

/** Masks an address for server logs ("n***@example.com") so the simulation's
 * log line is useful without writing full contact details into log files. */
function maskEmail(email) {
  const [local = '', domain = ''] = String(email).split('@');
  return `${local.charAt(0)}***@${domain}`;
}

/** Simulation path: build the real message (so a broken template still fails
 * loudly during demos), log a masked line, and discard it. */
function simulateReportEmail({ to, lead, offer }) {
  const { subject } = buildReportEmail({ lead, offer });
  console.log(`[email:SIMULATED] would send "${subject}" to ${maskEmail(to)} -- nothing was actually sent`);
}

let transporter = null;
let transportOverride = null; // injectable so tests can capture messages without a network

function getTransport() {
  if (transportOverride) return transportOverride;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transporter;
}

// ---------------------------------------------------------------------------
// Sanitization -- the offer figures in this email come FROM THE CLIENT. Nothing
// stops a caller from putting markup in a bank name, so every string is HTML-
// escaped before it touches the template and every number is coerced and
// checked finite. (The email only ever goes to the lead's own verified address,
// which limits the damage, but unescaped client text in an HTML email is still
// a hole worth closing.)
// ---------------------------------------------------------------------------
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function cleanText(value, max = 200) {
  const s = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function cleanNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Coerces a raw client-supplied offer snapshot into a safe, known shape. */
function sanitizeOffer(raw) {
  const o = raw || {};
  return {
    bankName: cleanText(o.bankName),
    productName: cleanText(o.productName),
    rate: cleanNumber(o.rate),
    emi: cleanNumber(o.emi),
    maxLoan: cleanNumber(o.maxLoan),
    termYears: cleanNumber(o.termYears),
    totalInterest: cleanNumber(o.totalInterest),
    docCharge: cleanNumber(o.docCharge),
    totalCostOfCredit: cleanNumber(o.totalCostOfCredit),
    ratesEffectiveDate: cleanText(o.ratesEffectiveDate, 40),
    productId: Number.isInteger(Number(o.productId)) && o.productId !== null && o.productId !== '' ? Number(o.productId) : null,
  };
}

// Deterministic thousands separators -- toLocaleString output varies with the
// Node build's ICU data, which isn't something an email's numbers should depend on.
function lkr(n) {
  if (n == null) return '—';
  return 'LKR ' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function buildReportEmail({ lead, offer }) {
  const o = sanitizeOffer(offer);
  const name = escapeHtml(cleanText(lead && lead.FullName, 100) || 'there');
  const bank = escapeHtml(o.bankName || 'the bank');
  const product = o.productName ? ` — ${escapeHtml(o.productName)}` : '';

  const rows = [
    ['Interest rate', o.rate != null ? `${o.rate.toFixed(2)}% p.a.` : '—'],
    ['Loan term', o.termYears != null ? `${o.termYears} years` : '—'],
    ['Estimated maximum loan', lkr(o.maxLoan)],
    ['Estimated monthly installment (EMI)', lkr(o.emi)],
    ['Total interest', lkr(o.totalInterest)],
    ['Documentation charge', lkr(o.docCharge)],
    ['Total cost of credit', lkr(o.totalCostOfCredit)],
  ];
  const rowsHtml = rows.map(([k, v]) =>
    `<tr><td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;color:#4b5563">${escapeHtml(k)}</td><td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;text-align:right">${escapeHtml(v)}</td></tr>`
  ).join('');

  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#111827;max-width:560px;margin:0 auto;padding:16px">
<h2 style="color:#0f766e;margin-bottom:4px">Your loan eligibility report</h2>
<p>Hi ${name},</p>
<p>Here is the offer summary you requested for <strong>${bank}${product}</strong>.</p>
<table style="width:100%;border-collapse:collapse;margin:12px 0">${rowsHtml}</table>
<p style="font-size:12px;color:#6b7280">These figures are estimates based on the details you entered${o.ratesEffectiveDate ? ` and rates effective ${escapeHtml(o.ratesEffectiveDate)}` : ''}. They are not a loan approval or an offer from the bank; final terms are subject to the bank's own assessment.</p>
<p style="font-size:12px;color:#6b7280">— Waby Loan</p>
</body></html>`;

  const text = [
    `Your loan eligibility report`, ``, `Hi ${cleanText(lead && lead.FullName, 100) || 'there'},`, ``,
    `Offer summary for ${o.bankName || 'the bank'}${o.productName ? ' — ' + o.productName : ''}:`, ``,
    ...rows.map(([k, v]) => `${k}: ${v}`), ``,
    `These figures are estimates and not a loan approval; final terms are subject to the bank's own assessment.`,
    `— Waby Loan`,
  ].join('\n');

  // Subjects are plain-text headers (not rendered HTML), but client-supplied text
  // still shouldn't carry angle brackets into a header some webmail UIs mishandle.
  const safeSubjectBank = (o.bankName || 'Waby Loan').replace(/[<>]/g, '');
  return { subject: `Your loan report — ${safeSubjectBank}`, html, text };
}

async function sendReportEmail({ to, lead, offer }) {
  const { subject, html, text } = buildReportEmail({ lead, offer });
  await getTransport().sendMail({ from: process.env.SMTP_FROM, to, subject, html, text });
}

module.exports = {
  isConfigured, deliveryMode, simulateReportEmail, sendReportEmail, buildReportEmail, sanitizeOffer, escapeHtml,
  _setTransportForTests: (t) => { transportOverride = t; },
};
