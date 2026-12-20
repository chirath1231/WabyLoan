import { Dialog } from './OfferDetailsModal';
import { formatLKR, formatRate, rateTypeLabel } from '../lib/format';
import { terms } from '../lib/loan';

export const MAX_COMPARE = 3;

/** Sticky bar listing the offers ticked with "+ Compare". */
export function CompareBar({ selected, onRemove, onOpen }) {
  if (!selected.length) return null;
  return (
    <div className="compare-bar" role="region" aria-label="Offers to compare">
      <div className="container compare-bar__inner">
        <div className="compare-bar__chips">
          {selected.map((o) => (
            <span key={o.key} className="compare-chip">
              {o.bankName} <small>· {o.productName}</small>
              <button type="button" aria-label={`Remove ${o.bankName} from compare`} onClick={() => onRemove(o.key)}>×</button>
            </span>
          ))}
          {selected.length < 2 && <span className="muted" style={{ fontSize: 13 }}>Select at least 2 offers (up to {MAX_COMPARE})</span>}
        </div>
        <button type="button" className="btn btn--primary btn--sm" disabled={selected.length < 2} onClick={onOpen}>
          Compare selected ({selected.length})
        </button>
      </div>
    </div>
  );
}

const ROWS = [
  { label: 'Loan amount', render: (o) => formatLKR(o.principal), num: true },
  { label: 'Monthly EMI', render: (o) => formatLKR(o.monthlyEmi), num: true },
  { label: 'Interest rate', render: (o) => `${formatRate(o.rate)} ${rateTypeLabel(o.rateType)}`.trim(), num: true },
  { label: 'Fees', render: (o) => formatLKR(o.fees), num: true },
  { label: 'Total repayable', render: (o) => formatLKR(o.totalRepayable), num: true, best: 'min', value: (o) => o.totalRepayable },
  { label: 'Guarantors', render: terms.guarantors },
  { label: 'Early settlement', render: terms.earlySettlement },
  { label: 'Processing time', render: terms.processing },
  { label: 'Salary credit required', render: terms.salaryCredit },
  { label: 'Late payment penalty', render: terms.latePenalty },
  { label: 'Remarks', render: (o) => (o.remarks?.length ? o.remarks.join('; ') : 'Standard credit assessment') },
];

export function CompareModal({ selected, onClose }) {
  return (
    <Dialog wide onClose={onClose} title={<h2 id="dialog-title">Compare {selected.length} options</h2>}>
      <div className="compare-table">
        <table style={{ minWidth: Math.max(selected.length * 200, 480) }}>
          <thead>
            <tr>
              <th aria-label="Detail" />
              {selected.map((o) => (
                <th key={o.key}>
                  <strong>{o.bankName}</strong>
                  <span className={`tag ${o.schemeApplied ? 'tag--violet' : ''}`}>{o.productName}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => {
              // Totals are only comparable when every offer is priced on the same amount (a capped bank lends less).
              const sameAmount = selected.every((o) => o.principal === selected[0].principal);
              const bestVal = row.best && sameAmount ? Math.min(...selected.map(row.value)) : null;
              return (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  {selected.map((o) => (
                    <td key={o.key} className={`${row.num ? 'n' : 'text'} ${row.best && row.value(o) === bestVal ? 'best' : ''}`}>{row.render(o)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="disclaimer" style={{ margin: 0 }}>Figures are indicative estimates. Open “Check Full Details” on any card for the full breakdown and amortization schedule.</p>
    </Dialog>
  );
}
