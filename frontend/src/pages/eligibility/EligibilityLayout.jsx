import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { useApplication } from '../../context/ApplicationContext';
import { Navbar } from '../../components/SiteChrome';
import { Icon } from '../../components/ui';
import { IMAGES } from '../../lib/icons';
import { formatLKR } from '../../lib/format';
import { buildEvaluateBody, documentsFor, incomeTotals, yearsToRetirement } from '../../lib/loan';

export const STEPS = [
  { path: '/eligibility/about-you', label: 'About you' },
  { path: '/eligibility/income', label: 'Your income' },
  { path: '/eligibility/loan-details', label: 'Loan details' },
];

/**
 * Asks the backend for a live maximum-loan estimate once there is enough to evaluate (debounced, so typing
 * doesn't fire a request per keystroke). Uses the unlock gate's aggregate figures, which cover every offer.
 */
function useEstimate(app, enabled) {
  const { unlock } = useApplication();
  const [est, setEst] = useState(null);
  const body = enabled ? JSON.stringify(buildEvaluateBody(app)) : null;
  useEffect(() => {
    if (!body) { setEst(null); return undefined; }
    let alive = true;
    const t = setTimeout(() => {
      api.evaluate(JSON.parse(body), unlock?.token)
        .then((r) => {
          if (!alive) return;
          const offers = (r.eligible || []).filter((o) => !o.locked);
          const maxLoan = r.gate?.maxLoanAcrossAll ?? Math.max(0, ...offers.map((o) => o.maxLoan || 0));
          const emis = offers.map((o) => o.emi).filter((n) => n > 0);
          const lowestEmi = r.gate?.lowestEmiAcrossAll ?? (emis.length ? Math.min(...emis) : 0);
          setEst({ maxLoan, lowestEmi, count: (r.eligible || []).length });
        })
        .catch(() => alive && setEst({ error: true }));
    }, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [body, unlock?.token]);
  return est;
}

function QuickEstimate({ step, onNext, nextLabel }) {
  const { app, master } = useApplication();
  const totals = incomeTotals(app);
  const combined = totals.net + (app.loanCategory === 'housing' && app.jointApplicant ? Number(app.coApplicantIncome) || 0 : 0);
  const ready = step >= 2 && totals.gross > 0 && !!app.occupation;
  const est = useEstimate(app, ready);
  const cat = master.loanCategories.find((c) => c.Code === app.loanCategory);
  const maxYears = yearsToRetirement(app);
  const obligations = app.hasObligations ? `${formatLKR(app.existingObligations)}${app.settleExistingLoans ? ' · settling' : ''}` : step >= 3 ? 'None' : '—';

  let estimateBody;
  if (!ready) estimateBody = <><strong>—</strong><p>{step < 2 ? 'Add your income in step 2 to see your estimate.' : 'Add your income to see your estimate.'}</p></>;
  else if (!est) estimateBody = <><strong>…</strong><p>Checking every lender…</p></>;
  else if (est.error) estimateBody = <><strong>—</strong><p>We couldn’t reach the lenders just now.</p></>;
  else if (!est.maxLoan) estimateBody = <><strong>LKR 0</strong><p>No lender can offer this yet. Try a longer period or lower amount.</p></>;
  else estimateBody = <><strong>{formatLKR(est.maxLoan)}</strong><p>Monthly payment from about {formatLKR(est.lowestEmi)}</p></>;

  return (
    <div className="card side-card">
      <img src={IMAGES.hero} alt="" />
      <div className="side-card__body">
        <h3>Your quick estimate</h3>
        <div className="kv"><span>Loan type</span><strong>{cat?.Label || '—'}</strong></div>
        <div className="kv"><span>Combined net income</span><strong>{step >= 2 && totals.gross > 0 ? formatLKR(combined) : '—'}</strong></div>
        <div className="kv"><span>Existing payments</span><strong>{obligations}</strong></div>
        <div className="kv"><span>Repayment period</span><strong>{step >= 3 ? `${app.termYears} years (max ${maxYears})` : `Up to ${maxYears} years`}</strong></div>
        <div className="divider" />
        <div className="estimate"><small>Estimated maximum loan</small>{estimateBody}</div>
        <div className="mini-steps">
          {STEPS.map((s, i) => (
            <div key={s.path} className={i + 1 === step ? 'is-current' : i + 1 < step ? 'is-done' : ''}>
              <i>{i + 1 < step ? '✓' : i + 1}</i>{s.label}
            </div>
          ))}
        </div>
        <button type="button" className="btn btn--primary btn--block" onClick={onNext}>{nextLabel}</button>
        <div className="side-foot"><Icon name="icon-shield-green-14" size={14} /> No impact on your credit score</div>
      </div>
    </div>
  );
}

function Stepper({ step }) {
  const navigate = useNavigate();
  return (
    <nav className="stepper" aria-label="Progress">
      {STEPS.map((s, i) => {
        const n = i + 1;
        const cls = n === step ? 'is-current' : n < step ? 'is-done' : '';
        return (
          <FragmentWithBar key={s.path} showBar={i > 0} done={n <= step}>
            <button type="button" className={`stepper__item ${cls}`} disabled={n >= step} onClick={() => navigate(s.path)} aria-current={n === step ? 'step' : undefined}>
              <span className="stepper__dot">{n < step ? <Icon name="icon-checkmark-white" size={14} /> : n}</span>
              <span className="stepper__text"><small>Step {n}</small><strong>{s.label}</strong></span>
            </button>
          </FragmentWithBar>
        );
      })}
    </nav>
  );
}
function FragmentWithBar({ showBar, done, children }) {
  return <>{showBar && <span className={`stepper__bar ${done ? 'is-done' : ''}`} />}{children}</>;
}

export function EligibilityLayout({ step, title, subtitle, onBack, backLabel, onNext, nextLabel, children, extraCard }) {
  const { app } = useApplication();
  return (
    <div className="page-tint">
      <Navbar />
      <main className="container elig">
        <div className="elig__hero">
          <div className="elig__title">
            <p className="crumbs"><Link to="/">Home</Link>&nbsp; / &nbsp;Check eligibility</p>
            <h1>Check your loan eligibility</h1>
            <p className="muted" style={{ fontSize: 16 }}>Step {step} of 3 · No documents needed, and checking won’t affect your credit score.</p>
            <div className="elig__checks">
              <span><Icon name="icon-check-green" /> Takes about 2 minutes</span>
              <span><Icon name="icon-check-green" /> Every lender compared</span>
              <span><Icon name="icon-check-green" /> No credit score impact</span>
            </div>
          </div>
          <img className="elig__photo" src={IMAGES['home-loans']} alt="" />
        </div>
        <Stepper step={step} />
        <div className="elig__cols">
          <form className="elig__form" noValidate onSubmit={(e) => { e.preventDefault(); onNext(); }}>
            <section className="form-card" aria-labelledby={`step-${step}-title`}>
              <div className="form-card__head">
                <span className="form-card__num">{step}</span>
                <div><h2 id={`step-${step}-title`}>{title}</h2><p>{subtitle}</p></div>
              </div>
              {children}
            </section>
            <div className="form-actions">
              <button type="button" className="btn btn--secondary" onClick={onBack}>{backLabel}</button>
              <button type="submit" className="btn btn--primary">{nextLabel}</button>
            </div>
          </form>
          <aside className="sidebar">
            <QuickEstimate step={step} onNext={onNext} nextLabel={nextLabel} />
            {extraCard || (
              <div className="card side-card">
                <img src={IMAGES.documents} alt="" style={{ height: 160 }} />
                <div className="side-card__body" style={{ gap: 12 }}>
                  <h3 style={{ fontSize: 16 }}>Documents to keep handy</h3>
                  <div className="doc-list">
                    {documentsFor(app.loanCategory).map((d) => <div key={d}><Icon name="icon-check-blue" /> {d}</div>)}
                  </div>
                </div>
              </div>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}
