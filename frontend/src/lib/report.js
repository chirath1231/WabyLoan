/**
 * Printable documents: the amortization schedule ("Print / Save PDF" in the details modal) and the full Loan Report.
 * Both are rendered into a hidden iframe and handed to the browser's print dialog, where "Save as PDF" makes the file —
 * no popup window (blocked by most browsers) and no PDF library.
 */
import { formatDate, formatLKR, formatRate, rateTypeLabel } from './format';
import { balanceAfter, buildAmortization, terms } from './loan';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STYLE = `
  * { box-sizing: border-box; }
  body { font-family: Inter, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #0e1726; margin: 0; padding: 28px; font-size: 12px; }
  h1 { font-size: 20px; margin: 0 0 2px; } h2 { font-size: 14px; margin: 22px 0 8px; } .muted { color: #5e6a7d; }
  .brand { color: #1550d6; font-weight: 700; font-size: 13px; margin-bottom: 14px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .tile { border: 1px solid #e2e7ef; border-radius: 8px; padding: 8px 10px; }
  .tile small { display: block; color: #5e6a7d; font-size: 10px; text-transform: uppercase; letter-spacing: .3px; }
  .tile strong { font-size: 13px; }
  table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #d5dbe4; padding: 5px 8px; }
  th { background: #f4f6fa; text-align: left; font-size: 11px; } td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
  ul { margin: 0; padding-left: 18px; } li { margin-bottom: 3px; }
  .page-break { page-break-before: always; }
  .foot { margin-top: 18px; font-size: 10px; color: #5e6a7d; }
  @page { margin: 14mm; }
`;

function printHtml(title, body) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`);
  doc.close();
  const go = () => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 1000);
  };
  // Give the iframe a tick to lay out before printing.
  setTimeout(go, 50);
}

/** The "In plain terms" bullets, worded for a fixed or a variable rate. Returned as plain text. */
export function plainTerms(offer) {
  const years = Math.ceil(offer.months / 12);
  const rate = `${Number(offer.rate).toFixed(2)}%`;
  const lines = offer.rateType === 'fixed'
    ? [`Fixed Rate Applied: Interest is locked at ${rate} p.a. for the entire ${years}-year term.`,
      `Predictable Payments: Your monthly installment remains constant at ${formatLKR(offer.monthlyEmi)}.`]
    : [`${offer.rateType === 'flat' ? 'Flat' : 'Variable'} Rate Applied: Currently set at ${rate} p.a.${offer.rateType === 'flat' ? '' : ' subject to future market revisions'}.`,
      `Initial Installment: Starting monthly EMI is ${formatLKR(offer.monthlyEmi)}${offer.rateType === 'flat' ? '' : ' based on the current floating rate'}.`];
  lines.push(`Your loan is fully repaid by Year ${years} (Month ${offer.months}).`);
  return lines;
}

function scheduleTable(offer, schedule, view) {
  const rows = view === 'annual' ? schedule.yearly : schedule.monthly;
  const head = view === 'annual' ? 'Year' : 'Month';
  return `<table><thead><tr><th>${head}</th><th class="n">${view === 'annual' ? 'Total Paid' : 'Monthly Payment'}</th><th class="n">Interest Paid</th><th class="n">Principal Paid</th><th class="n">Remaining Balance</th></tr></thead><tbody>${
    rows.map((r) => `<tr><td>${view === 'annual' ? r.year : r.month}</td><td class="n">${formatLKR(r.payment)}</td><td class="n">${formatLKR(r.interest)}</td><td class="n">${formatLKR(r.principal)}</td><td class="n"><b>${formatLKR(r.balance)}</b></td></tr>`).join('')
  }</tbody></table>`;
}

const header = (offer, title) => `
  <div class="brand">WabyLoan</div>
  <h1>${esc(title)}</h1>
  <p class="muted">${esc(offer.bankName)} — ${esc(offer.productName)} · ${formatRate(offer.rate)} ${rateTypeLabel(offer.rateType)} · ${offer.months} months</p>`;

export function printSchedule(offer, view) {
  const schedule = buildAmortization(offer);
  printHtml(`${offer.bankName} — Amortization Schedule`, `
    ${header(offer, 'Amortization Schedule')}
    <h2>In plain terms</h2><ul>${plainTerms(offer).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    <h2>${view === 'annual' ? 'Annual summary' : 'Monthly schedule'}</h2>
    ${scheduleTable(offer, schedule, view)}
    <p class="foot">Figures are indicative and assume the rate stays at ${Number(offer.rate).toFixed(2)}% and every installment is paid on time. Generated ${formatDate(new Date())}.</p>`);
}

/** The full Loan Report: summary, costs, servicing terms, milestone balances, then the complete schedule. */
export function printLoanReport(offer, { applicantSummary } = {}) {
  const schedule = buildAmortization(offer);
  const milestones = [12, 24, 36].filter((m) => m < offer.months).map((m) => ({ label: `After ${m / 12} year${m === 12 ? '' : 's'}`, m }));
  milestones.push({ label: `At maturity (${offer.months} months)`, m: offer.months });
  const paidTo = (m) => schedule.monthly.slice(0, m).reduce((a, r) => a + r.payment, 0);
  const tile = (label, value) => `<div class="tile"><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`;
  const termRows = [
    ['Guarantors', terms.guarantors(offer)],
    ['Early settlement', terms.earlySettlement(offer)],
    ['Processing time', terms.processing(offer)],
    ['Salary credit required', terms.salaryCredit(offer)],
    ['Late payment penalty', terms.latePenalty(offer)],
  ];

  printHtml(`${offer.bankName} — Loan Report`, `
    ${header(offer, 'Loan Report')}
    ${applicantSummary ? `<p class="muted">Your profile: ${esc(applicantSummary)}</p>` : ''}
    ${offer.ratesEffectiveDate ? `<p class="muted">Rates effective ${esc(formatDate(offer.ratesEffectiveDate))}</p>` : ''}

    <h2>Cost summary</h2>
    <div class="grid">
      ${tile('Principal', formatLKR(offer.principal))}
      ${tile('Interest rate', `${formatRate(offer.rate)} ${rateTypeLabel(offer.rateType)}`)}
      ${tile('Monthly EMI', formatLKR(offer.monthlyEmi))}
      ${tile('Total interest', formatLKR(offer.interest))}
      ${tile('Documentation charge', formatLKR(offer.docCharge))}
      ${offer.legalFee > 0 ? tile('Legal & valuation fee', formatLKR(offer.legalFee)) : tile('Tenure', `${offer.months} months`)}
    </div>
    <div class="tile" style="margin-top:8px"><small>Total cost (principal + interest + charges)</small><strong>${formatLKR(offer.totalRepayable)}</strong></div>

    <h2>Loan terms &amp; conditions</h2>
    <table><tbody>${termRows.map(([k, v]) => `<tr><th style="width:40%">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</tbody></table>

    <h2>How your balance falls</h2>
    <table><thead><tr><th>Milestone</th><th class="n">Paid so far</th><th class="n">Outstanding balance</th></tr></thead><tbody>${
      milestones.map(({ label, m }) => `<tr><td>${esc(label)}</td><td class="n">${formatLKR(paidTo(m))}</td><td class="n">${formatLKR(balanceAfter(schedule, offer.principal, m))}</td></tr>`).join('')
    }</tbody></table>

    <h2>In plain terms</h2><ul>${plainTerms(offer).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    ${offer.remarks?.length ? `<h2>Lender remarks</h2><ul>${offer.remarks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}

    <div class="page-break"></div>
    ${header(offer, 'Amortization Schedule')}
    <h2>Monthly schedule</h2>
    ${scheduleTable(offer, schedule, 'monthly')}
    <p class="foot">Figures are indicative and based on lender-published rates; final terms depend on the lender's approval. Balances assume the rate stays at ${Number(offer.rate).toFixed(2)}% and every installment is paid on time. Generated ${formatDate(new Date())}.</p>`);
}
