import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApplication } from '../context/ApplicationContext';
import { Footer, Navbar } from '../components/SiteChrome';
import { LockedOfferCard, OfferCard } from '../components/OfferCard';
import { UnlockModal } from '../components/UnlockModal';
import { Icon, Note, Segmented, Spinner } from '../components/ui';
import { formatLKR, formatLKRShort } from '../lib/format';
import { SORTS, loanTypeShort, requestedAmount } from '../lib/loan';
import { useEvaluation } from '../lib/useEvaluation';

/** "Lower rate, but LKR 95,000 in fees makes it LKR 32,200 more expensive overall." */
function insightFor(offer, best) {
  if (!best || offer === best || offer.partial || best.partial) return null;
  if (offer.rate < best.rate && offer.totalRepayable > best.totalRepayable) {
    return `Lower rate, but ${formatLKR(offer.fees)} in fees makes it ${formatLKR(offer.totalRepayable - best.totalRepayable)} more expensive overall.`;
  }
  return null;
}

export function requirementSummary(app, master) {
  const sector = master.sectors.find((s) => s.Code === app.sector)?.Label;
  return [loanTypeShort(app.loanCategory), formatLKRShort(requestedAmount(app)), `${app.termYears} year${app.termYears > 1 ? 's' : ''}`, sector].filter(Boolean).join(' · ');
}

export default function ResultsPage() {
  const { app, master, unlock } = useApplication();
  const navigate = useNavigate();
  const result = useEvaluation();
  const [sort, setSort] = useState('total');
  const [showUnlock, setShowUnlock] = useState(false);

  const best = result.offers?.[0];
  const sorted = useMemo(() => {
    if (!result.offers) return [];
    const fn = SORTS.find((s) => s.key === sort).fn;
    return [...result.offers].sort(fn);
  }, [result.offers, sort]);
  const comparable = (result.offers || []).filter((o) => !o.partial);
  const avgTotal = comparable.length > 1 ? comparable.reduce((s, o) => s + o.totalRepayable, 0) / comparable.length : 0;
  const savings = best && !best.partial && avgTotal ? Math.round(avgTotal - best.totalRepayable) : 0;
  const totalOffers = (result.offers?.length || 0) + (result.gate?.hiddenOfferCount || 0);
  const locked = result.gate?.locked && !unlock;

  return (
    <div className="page-tint">
      <Navbar />
      <main className="container results">
        <div className="results__head">
          <div>
            <p className="crumbs"><Link to="/">Home</Link>&nbsp; / &nbsp;<Link to="/eligibility/about-you">Check eligibility</Link>&nbsp; / &nbsp;Results</p>
            <h1>Your best matches</h1>
            <p className="muted">Ranked by total amount you’ll repay</p>
          </div>
        </div>

        <div className="summary-bar">
          <span>{requirementSummary(app, master)}</span>
          <Link to="/eligibility/about-you"><Icon name="icon-edit" size={14} /> Edit</Link>
        </div>

        {result.loading && <div className="center-pad"><Spinner /><p>Comparing every lender…</p></div>}

        {result.error && (
          <div className="empty-state">
            <h2 style={{ fontSize: 20 }}>We couldn’t load your offers</h2>
            <p className="muted">{result.error}</p>
            <button type="button" className="btn btn--primary" onClick={result.retry}>Try again</button>
          </div>
        )}

        {!result.loading && !result.error && (
          <>
            <div className="results__tools">
              <Segmented label="Sort offers by" value={sort} onChange={setSort} options={SORTS.map((s) => ({ value: s.key, label: s.label }))} />
              <p className="muted" style={{ fontSize: 13 }}>
                {totalOffers} offer{totalOffers === 1 ? '' : 's'} found{locked ? ` · showing top ${result.offers.length}` : ''}
              </p>
            </div>

            {result.offers.length === 0 && (
              <div className="empty-state">
                <h2 style={{ fontSize: 20 }}>No lender can offer this loan yet</h2>
                <p className="muted">Try a longer repayment period, a smaller amount, or check your income details.</p>
                <button type="button" className="btn btn--primary" onClick={() => navigate('/eligibility/loan-details')}>Change loan details</button>
              </div>
            )}

            <div className="offers">
              {sorted.map((o) => {
                const insight = insightFor(o, best);
                const idx = result.offers.indexOf(o);
                return (
                  <div className="offer-stack" key={o.key}>
                    <OfferCard offer={o} best={o === best && !o.partial} savings={o === best ? savings : 0} to={`/results/${idx}`} />
                    {insight && <Note tone="amber">{insight}</Note>}
                  </div>
                );
              })}
              {locked && (
                <div className="offer-stack">
                  <div className="unlock-card">
                    <h3>{result.gate.lockedBankCount} more bank{result.gate.lockedBankCount === 1 ? '' : 's'} can lend to you</h3>
                    <p>Verify your phone number to see all {totalOffers} offers side by side. It’s free and won’t affect your credit score.</p>
                    <button type="button" className="btn btn--light" onClick={() => setShowUnlock(true)}>See all {totalOffers} offers</button>
                  </div>
                  {result.locked.slice(0, 3).map((o) => <LockedOfferCard key={o.bankId} offer={o} />)}
                </div>
              )}
            </div>

            {result.ineligible.length > 0 && (
              <details>
                <summary>Why some lenders aren’t shown ({result.ineligible.length})</summary>
                <div className="ineligible-list">
                  {result.ineligible.map((r, i) => <div key={`${r.bankId}-${r.productName}-${i}`}><strong>{r.bankName} · {r.productName}</strong><span>{r.reason}</span></div>)}
                </div>
              </details>
            )}

            <p className="disclaimer">Figures are indicative and based on lender-published rates. Final terms depend on the lender’s approval.</p>
          </>
        )}
      </main>
      <Footer />
      {showUnlock && <UnlockModal onClose={() => setShowUnlock(false)} />}
    </div>
  );
}
