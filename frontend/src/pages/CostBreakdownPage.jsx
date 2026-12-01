import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { Footer, Navbar } from '../components/SiteChrome';
import { UnlockModal } from '../components/UnlockModal';
import { Icon, Note, Spinner } from '../components/ui';
import { IMAGES } from '../lib/icons';
import { formatLKR, formatRate } from '../lib/format';
import { documentsFor, incomeTotals, leadProfile, requestedAmount } from '../lib/loan';
import { useEvaluation } from '../lib/useEvaluation';

const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

function whyBullets(offer, offers, app) {
  const out = [];
  const comparable = offers.filter((o) => !o.partial);
  if (offers[0] === offer && comparable.length > 1) {
    const avg = comparable.reduce((s, o) => s + o.totalRepayable, 0) / comparable.length;
    out.push(`Lowest total repayable of ${comparable.length} offers — ${formatLKR(avg - offer.totalRepayable)} below average`);
  } else if (offers[0] !== offer) {
    out.push(`${formatLKR(offer.totalRepayable - offers[0].totalRepayable)} more than your best match over the full term`);
  }
  if (offer.insuranceRequired === 'none' && offer.collateralRequired === 'none') out.push('No compulsory insurance or collateral');
  else if (offer.insuranceRequired === 'none') out.push('No compulsory insurance');
  if (offer.guarantorRequired === '0' || offer.guarantorRequired === 0) out.push('No guarantors required');
  const net = incomeTotals(app).net;
  if (net > 0) {
    const share = pct(offer.monthlyEmi, net);
    out.push(`EMI is ${share}% of your net income${share <= 40 ? ', within a healthy range' : ' — make sure it fits your budget'}`);
  }
  return out;
}

export default function CostBreakdownPage() {
  const { index } = useParams();
  const navigate = useNavigate();
  const { app, unlock } = useApplication();
  const result = useEvaluation();
  const [showUnlock, setShowUnlock] = useState(false);
  const [apply, setApply] = useState({ busy: false, done: false, error: '' });

  if (result.loading) return <div className="page-tint"><Navbar /><div className="center-pad"><Spinner /><p>Loading offer…</p></div></div>;
  const offer = result.offers?.[Number(index)];
  if (!offer) {
    return (
      <div className="page-tint"><Navbar />
        <div className="container center-pad"><p>{result.error || 'This offer is no longer available.'}</p><Link className="btn btn--primary" to="/results">Back to results</Link></div>
      </div>
    );
  }

  const isBest = result.offers[0] === offer && !offer.partial;
  const total = offer.totalRepayable;
  const parts = [
    { label: 'Principal', value: offer.principal, color: 'var(--blue)' },
    { label: 'Interest', value: offer.interest, color: 'var(--blue-200)' },
    { label: 'Fees & charges', value: offer.fees, color: 'var(--amber)' },
  ];
  const rateType = offer.rateType === 'fixed' ? ' (fixed)' : offer.rateType === 'variable' ? ' (variable)' : offer.rateType === 'flat' ? ' (flat)' : '';

  async function applyNow(token = unlock?.token) {
    setApply({ busy: true, done: false, error: '' });
    const payload = {
      offer: { bankName: offer.bankName, productName: offer.productName, rate: offer.rate, emi: offer.monthlyEmi, maxLoan: offer.principal, termYears: app.termYears, totalInterest: offer.interest, docCharge: offer.docCharge, totalCostOfCredit: offer.interest + offer.fees, ratesEffectiveDate: offer.ratesEffectiveDate, productId: offer.productId },
      sourceTrigger: 'apply_card',
      loanCategory: app.loanCategory,
      profile: leadProfile(app),
    };
    try {
      await api.saveOffer(payload, token);
      await api.requestConsultant({ profile: leadProfile(app) }, token);
      setApply({ busy: false, done: true, error: '' });
    } catch (e) {
      if (e.status === 401) { setApply({ busy: false, done: false, error: '' }); setShowUnlock(true); return; }
      setApply({ busy: false, done: false, error: e.message });
    }
  }

  return (
    <div className="page-tint">
      <Navbar />
      <main className="container">
        <div style={{ paddingTop: 40 }}>
          <p className="crumbs"><Link to="/results">Results</Link>&nbsp; / &nbsp;Cost breakdown</p>
          <h1 style={{ fontSize: 32, letterSpacing: -0.6, marginTop: 8 }}>Cost breakdown</h1>
          <p className="muted">{offer.bankName} · {offer.productName}</p>
        </div>
        <div className="breakdown">
          <div className="breakdown__main">
            <section className="card total-card" aria-label="Total cost">
              <small>Total you’ll repay</small>
              <strong>{formatLKR(total)}</strong>
              <p className="muted" style={{ fontSize: 13 }}>{formatLKR(offer.monthlyEmi)} / month for {offer.months} months</p>
              <div className="stack-bar" aria-hidden="true">
                {parts.map((p) => <div key={p.label} style={{ flex: Math.max(p.value, 0), background: p.color }} />)}
              </div>
              {parts.map((p) => (
                <div className="legend" key={p.label}>
                  <i style={{ background: p.color }} />
                  <span>{p.label} &nbsp;·&nbsp; {pct(p.value, total)}%</span>
                  <strong>{formatLKR(p.value)}</strong>
                </div>
              ))}
              {offer.partial && <Note tone="amber">This lender can offer up to {formatLKR(offer.maxLoan)}, less than the {formatLKR(requestedAmount(app))} you asked for. These figures are for the amount it can lend.</Note>}
            </section>

            <section className="why" aria-label="Why this offer">
              <h3><Icon name="icon-star-green-18" size={18} /> {isBest ? 'Why this is your best match' : 'How this offer compares'}</h3>
              {whyBullets(offer, result.offers, app).map((b) => <div key={b}><Icon name="icon-check-green" /> <span>{b}</span></div>)}
            </section>

            <section className="card facts" aria-label="Key facts">
              <div><span>Interest rate</span><strong>{formatRate(offer.rate)}{rateType}</strong></div>
              {offer.benchmarkLabel && <div><span>Rate basis</span><strong>{offer.benchmarkLabel} {offer.benchmarkRate}% + {offer.benchmarkMargin}%</strong></div>}
              <div><span>Tenure</span><strong>{offer.months} months</strong></div>
              <div><span>Processing fee</span><strong>{formatLKR(offer.docCharge)}{offer.principal ? ` (${((offer.docCharge / offer.principal) * 100).toFixed(1)}%)` : ''}</strong></div>
              {offer.legalFee > 0 && <div><span>Legal &amp; valuation fee</span><strong>{formatLKR(offer.legalFee)}</strong></div>}
              <div><span>Early settlement fee</span><strong>{offer.earlySettlementAllowed === false ? 'Not allowed' : offer.earlySettlementChargePct != null ? `${offer.earlySettlementChargePct}% of balance` : 'Not specified'}</strong></div>
              <div><span>Decision time</span><strong>{offer.processingDays ? `~${offer.processingDays} working days` : 'Not specified'}</strong></div>
              {offer.netCashInHand != null && <div><span>Cash in hand after settling loans</span><strong>{formatLKR(offer.netCashInHand)}</strong></div>}
            </section>

            {offer.remarks?.length > 0 && (
              <section className="card facts" aria-label="Lender remarks">
                {offer.remarks.map((r, i) => <div key={i}><span>{r}</span></div>)}
              </section>
            )}
          </div>

          <aside className="breakdown__main">
            <section className="card docs-card">
              <img src={IMAGES.documents} alt="" />
              <h3>Documents you’ll need</h3>
              {documentsFor(app.loanCategory).map((d) => <div className="doc-row" key={d}><span><Icon name="icon-doc" /></span>{d}</div>)}
            </section>
            <div className="actions-col">
              {apply.done ? (
                <Note tone="green">Thanks! A WabyLoan consultant will call you about {offer.bankName}’s offer shortly.</Note>
              ) : (
                <button type="button" className="btn btn--primary btn--block" disabled={apply.busy} onClick={() => (unlock || result.anonymousMode ? applyNow() : setShowUnlock(true))}>
                  {apply.busy ? 'Sending…' : `Apply with ${offer.bankName}`}
                </button>
              )}
              {apply.error && <Note tone="red">{apply.error}</Note>}
              <button type="button" className="btn btn--secondary btn--block" onClick={() => navigate('/results')}>Compare with another offer</button>
            </div>
          </aside>
        </div>
      </main>
      <Footer />
      {showUnlock && (
        <UnlockModal title={`Apply with ${offer.bankName}`} intro="Verify your phone number and a WabyLoan consultant will help you apply. It’s free."
          onClose={() => setShowUnlock(false)} onUnlocked={(u) => applyNow(u.token)} />
      )}
    </div>
  );
}
