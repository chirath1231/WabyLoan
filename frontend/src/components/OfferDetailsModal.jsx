import { useEffect, useMemo, useState } from 'react';
import { Segmented } from './ui';
import { formatLKR, rateTypeLabel } from '../lib/format';
import { balanceAfter, buildAmortization, loanTypeShort, monthlyPayment } from '../lib/loan';
import { plainTerms, printSchedule } from '../lib/report';

/** Full-screen dialog shell: backdrop click and Escape close it, and the page behind stops scrolling. */
export function Dialog({ title, onClose, wide, children, labelledBy = 'dialog-title' }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'modal--wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        {title}
        <button type="button" className="dialog__close" aria-label="Close" onClick={onClose}>×</button>
        {children}
      </div>
    </div>
  );
}

const Tile = ({ label, value, span, accent }) => (
  <div className={`stat-tile ${span ? 'stat-tile--span' : ''}`}>
    <small>{label}</small>
    <strong className={accent ? 'accent' : undefined}>{value}</strong>
  </div>
);

/** "Check Full Details": Overview (costs, rate-rise risk, milestone balance checker) and the Amortization Schedule. */
export function OfferDetailsModal({ offer, loanCategory, sectorLabel, onClose }) {
  const [tab, setTab] = useState('overview');
  const [view, setView] = useState('monthly');
  const schedule = useMemo(() => buildAmortization(offer), [offer]);
  const totalYears = Math.max(1, Math.ceil(offer.months / 12));
  const [k, setK] = useState(Math.min(36, offer.months));
  const balance = balanceAfter(schedule, offer.principal, Math.max(0, Math.min(Number(k) || 0, offer.months)));
  const rise = (pct) => monthlyPayment(offer.principal, offer.rate + pct, offer.months, offer.isFlatRate);
  const rows = view === 'annual' ? schedule.yearly : schedule.monthly;

  return (
    <Dialog wide onClose={onClose} title={(
      <div className="dialog__head">
        <div className="dialog__title-row">
          <h2 id="dialog-title">{offer.bankName}</h2>
          <span className={`tag ${offer.schemeApplied ? 'tag--violet' : ''}`}>{offer.productName}</span>
          {offer.promotional && <span className="tag tag--red">Promotional rate</span>}
        </div>
        <p className="muted mono">{loanTypeShort(loanCategory, 'Personal')} Loan · {sectorLabel} · {totalYears} year term</p>
      </div>
    )}>
      <Segmented label="Offer details" value={tab} onChange={setTab}
        options={[{ value: 'overview', label: 'Overview' }, { value: 'schedule', label: 'Amortization Schedule' }]} />

      {tab === 'overview' ? (
        <div className="details">
          <div className="stat-grid">
            <Tile label="Principal" value={formatLKR(offer.principal)} />
            <Tile label="Total interest" value={formatLKR(offer.interest)} />
            <Tile label="Doc. charge" value={formatLKR(offer.docCharge)} />
            <Tile label="Est. monthly EMI" value={formatLKR(offer.monthlyEmi)} />
            <Tile span label="Total cost (principal + interest + charges)" value={formatLKR(offer.totalRepayable)} />
            {offer.legalFee > 0 && <Tile label="Legal & valuation fee" value={formatLKR(offer.legalFee)} />}
            {offer.downPayment > 0 && <Tile label="Down payment" value={formatLKR(offer.downPayment)} />}
          </div>

          {offer.rateType === 'fixed' ? (
            <div className="note note--green"><p><strong>Fixed-rate guarantee.</strong> Your rate and installment stay the same for the whole term, whatever happens to market rates.</p></div>
          ) : (
            <section>
              <h4 className="details__label">If interest rates rise ({offer.rateType === 'flat' ? 'rate-revision' : 'variable-rate'} risk)</h4>
              <div className="stat-grid stat-grid--3 center">
                <Tile label="Today" value={formatLKR(offer.monthlyEmi)} />
                <Tile label="+1%" value={formatLKR(rise(1))} />
                <Tile label="+2%" value={formatLKR(rise(2))} />
              </div>
            </section>
          )}

          <section>
            <h4 className="details__label">Milestone balance checker</h4>
            <div className="milestones">
              {Array.from({ length: totalYears - 1 }, (_, i) => i + 1).map((y) => (
                <button key={y} type="button" className="chip" aria-pressed={Number(k) === y * 12} onClick={() => setK(y * 12)}>After {y} yr{y === 1 ? '' : 's'}</button>
              ))}
              <button type="button" className="chip" aria-pressed={Number(k) === offer.months} onClick={() => setK(offer.months)}>At Maturity ({totalYears} yr{totalYears === 1 ? '' : 's'})</button>
              <label className="milestones__months">
                <input type="number" min={0} max={offer.months} value={k} aria-label="Months paid" onChange={(e) => setK(e.target.value === '' ? '' : Math.max(0, Math.min(offer.months, Number(e.target.value))))} />
                <span>months</span>
              </label>
            </div>
            <Tile span accent label="Estimated outstanding balance" value={`${formatLKR(balance)}${Number(k) >= offer.months ? ' (fully repaid)' : ''}`} />
          </section>
        </div>
      ) : (
        <div className="details">
          <div className="details__bar">
            <h4 className="details__label">In plain terms:</h4>
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => printSchedule(offer, view)}>Print / Save PDF</button>
          </div>
          <ul className="plain-terms">
            {plainTerms(offer).map((l) => <li key={l}>{l}</li>)}
          </ul>
          <div className="details__bar">
            <Segmented label="Schedule view" value={view} onChange={setView}
              options={[{ value: 'monthly', label: 'Monthly View (All Months)' }, { value: 'annual', label: 'Annual Summary' }]} />
            {offer.rateType && <span className={`rate-badge rate-badge--${offer.rateType}`}>{rateTypeLabel(offer.rateType)}</span>}
          </div>
          <div className="schedule" style={{ maxHeight: view === 'monthly' && offer.months > 14 ? 420 : 'none' }}>
            <table>
              <thead>
                <tr>
                  <th>{view === 'annual' ? 'Year' : 'Month'}</th>
                  <th className="n">{view === 'annual' ? 'Total Paid' : 'Monthly Payment'}</th>
                  <th className="n">Interest Paid</th>
                  <th className="n">Principal Paid</th>
                  <th className="n">Remaining Balance</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.month ?? `y${r.year}`}>
                    <td>{r.month ?? r.year}</td>
                    <td className="n">{formatLKR(r.payment)}</td>
                    <td className="n">{formatLKR(r.interest)}</td>
                    <td className="n">{formatLKR(r.principal)}</td>
                    <td className="n"><strong>{formatLKR(r.balance)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Dialog>
  );
}
