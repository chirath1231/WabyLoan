import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { Footer, Navbar } from '../components/SiteChrome';
import { LockedOfferCard, OfferCard } from '../components/OfferCard';
import { OfferDetailsModal } from '../components/OfferDetailsModal';
import { CompareBar, CompareModal, MAX_COMPARE } from '../components/Compare';
import { UnlockModal } from '../components/UnlockModal';
import { Icon, Note, Segmented, Spinner } from '../components/ui';
import { formatLKR, formatLKRShort } from '../lib/format';
import { OFFER_FILTERS, RATE_FILTERS, SORTS, leadProfile, loanTypeShort, requestedAmount, stepAmount, tenureRange } from '../lib/loan';
import { printLoanReport } from '../lib/report';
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

/** Slider that moves freely but only commits its value once the user pauses (a tenure change re-runs the engine). */
function useSliderValue(value, commit, delay = 350) {
  const [local, setLocal] = useState(value);
  const timer = useRef(null);
  useEffect(() => { setLocal(value); }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onChange = (v) => {
    setLocal(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(v), delay);
  };
  return [local, onChange];
}

function TermTicks({ min, max }) {
  let years = [];
  if (max - min + 1 <= 10) for (let y = min; y <= max; y++) years.push(y);
  else {
    years = [min];
    for (let y = Math.ceil(min / 5) * 5; y < max; y += 5) if (y > min) years.push(y);
    years.push(max);
  }
  return <div className="ticks" aria-hidden="true">{years.map((y) => <span key={y}>{y}</span>)}</div>;
}

export default function ResultsPage() {
  const { app, update, master, unlock } = useApplication();
  const navigate = useNavigate();
  const result = useEvaluation();
  const [sort, setSort] = useState('total');
  const [filter, setFilter] = useState('all');
  const [compareKeys, setCompareKeys] = useState([]);
  const [showCompare, setShowCompare] = useState(false);
  const [details, setDetails] = useState(null);
  const [showUnlock, setShowUnlock] = useState(null); // null | { reason: 'offers' } | { reason: 'report', offer }

  const offers = result.offers || [];
  const best = offers[0];
  const anyScheme = offers.some((o) => o.schemeApplied);
  const rateFilter = app.rateFilter || 'all';

  // A filter whose option disappeared (no professional scheme / no fixed offers any more) falls back to "all"
  // instead of leaving an empty list behind.
  useEffect(() => { if (filter === 'scheme' && !anyScheme && !result.loading) setFilter('all'); }, [filter, anyScheme, result.loading]);
  useEffect(() => {
    if (result.loading || !result.raw) return;
    if ((rateFilter === 'fixed' && !result.hasFixed) || (rateFilter === 'variable' && !result.hasVariable)) update({ rateFilter: 'all' });
  }, [rateFilter, result.hasFixed, result.hasVariable, result.loading, result.raw, update]);

  const sorted = useMemo(() => {
    const sortFn = SORTS.find((s) => s.key === sort).fn;
    const filterFn = OFFER_FILTERS.find((f) => f.key === filter)?.fn || (() => true);
    return offers.filter(filterFn).sort(sortFn);
  }, [offers, sort, filter]);

  const compared = useMemo(() => compareKeys.map((k) => offers.find((o) => o.key === k)).filter(Boolean), [compareKeys, offers]);
  const comparable = offers.filter((o) => !o.partial);
  const avgTotal = comparable.length > 1 ? comparable.reduce((s, o) => s + o.totalRepayable, 0) / comparable.length : 0;
  const savings = best && !best.partial && avgTotal ? Math.round(avgTotal - best.totalRepayable) : 0;
  const totalOffers = offers.length + (result.gate?.hiddenOfferCount || 0);
  const locked = result.gate?.locked && !unlock;

  // Target Loan Amount slider: top = the most the applicant could borrow anywhere (kept while a tenure change reloads).
  const lastMax = useRef(0);
  if (result.maxBorrowable > 0) lastMax.current = result.maxBorrowable;
  const amountMax = Math.max(Math.ceil((lastMax.current || requestedAmount(app)) / 50000) * 50000, 100000);
  const want = requestedAmount(app);
  const [amount, setAmount] = useSliderValue(want, (v) => update({ targetAmount: v }), 150);
  const tenure = tenureRange(app.loanCategory, app);
  const [term, setTerm] = useSliderValue(app.termYears, (v) => update({ termYears: v }));

  const sector = master.sectors.find((s) => s.Code === app.sector)?.Label;
  const occupation = master.occupations?.find((o) => o.Code === app.occupation)?.Label;
  const sectorLabelFor = (o) => (!o.eligibleSector || o.eligibleSector === 'all' ? 'All Sectors' : `${master.sectors.find((s) => s.Code === o.eligibleSector)?.Label || o.eligibleSector} Sector`);

  function toggleCompare(key, on) {
    setCompareKeys((ks) => (on ? (ks.includes(key) || ks.length >= MAX_COMPARE ? ks : [...ks, key]) : ks.filter((k) => k !== key)));
  }

  function downloadReport(offer, token = unlock?.token) {
    printLoanReport(offer, { applicantSummary: [requirementSummary(app, master), occupation].filter(Boolean).join(' · ') });
    // Recorded quietly on the applicant's lead; never blocks or delays the download.
    api.reportDownload({
      offer: { bankName: offer.bankName, productName: offer.productName, rate: offer.rate, emi: offer.monthlyEmi, maxLoan: offer.principal, termYears: Math.round(offer.months / 12), totalInterest: offer.interest, docCharge: offer.docCharge, totalCostOfCredit: offer.interest + offer.fees, ratesEffectiveDate: offer.ratesEffectiveDate, productId: offer.productId },
      loanCategory: app.loanCategory,
      profile: leadProfile(app),
    }, token).catch(() => {});
  }
  const onReport = (offer) => (unlock || result.anonymousMode ? downloadReport(offer) : setShowUnlock({ reason: 'report', offer }));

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
          <span>
            {requirementSummary(app, master)}
            {anyScheme && <b className="scheme-note"> · Professional scheme rate applied</b>}
          </span>
          <Link to="/eligibility/about-you"><Icon name="icon-edit" size={14} /> Edit</Link>
        </div>

        <section className="card eligibility-panel" aria-label="Your eligibility summary">
          <div className="eligibility-panel__head">
            <h2>Your eligibility summary</h2>
            <p className="muted">{[`${loanTypeShort(app.loanCategory)} Loan`, sector && `${sector} Sector`, occupation].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="eligibility-panel__grid">
            <div className="slider-box">
              <div className="slider-box__head">
                <label htmlFor="target-amount">Target Loan Amount</label>
                {Number(app.targetAmount) > 0 && app.targetAmount !== stepAmount(app) && (
                  <button type="button" className="link-btn" onClick={() => update({ targetAmount: null })}>Reset to {formatLKRShort(stepAmount(app))}</button>
                )}
              </div>
              <strong className="slider-box__value">{formatLKR(amount)}</strong>
              <input id="target-amount" type="range" min={100000} max={amountMax} step={50000} value={Math.min(amount, amountMax)}
                onChange={(e) => setAmount(Number(e.target.value))} aria-valuetext={formatLKR(amount)} />
              <p className="slider-box__hint">
                {lastMax.current > 0 && <>You could borrow up to {formatLKR(lastMax.current)} at the most generous bank. </>}
                Each bank below shows what it can actually sanction you. Banks with a lower limit are marked “Capped by bank limit”.
              </p>
            </div>
            <div className="slider-box">
              <div className="slider-box__head"><label htmlFor="tenure">Tenure Preference</label></div>
              <strong className="slider-box__value">{term} yr{term === 1 ? '' : 's'} ({term * 12} months)</strong>
              <input id="tenure" type="range" min={tenure.min} max={tenure.max} step={1} value={Math.min(Math.max(term, tenure.min), tenure.max)}
                onChange={(e) => setTerm(Number(e.target.value))} aria-valuetext={`${term} years`} />
              <TermTicks min={tenure.min} max={tenure.max} />
            </div>
          </div>
        </section>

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
            <div className="filter-bar">
              <div className="filter-bar__chips" role="group" aria-label="Filter offers">
                {OFFER_FILTERS.filter((f) => !f.onlyIfAny || anyScheme).map((f) => (
                  <button key={f.key} type="button" className="filter-chip" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>
                ))}
              </div>
              <div className="filter-bar__rate" role="group" aria-label="Rate type">
                <span>Rate:</span>
                {RATE_FILTERS.map((r) => {
                  const unavailable = (r.key === 'fixed' && !result.hasFixed) || (r.key === 'variable' && !result.hasVariable);
                  return (
                    <button key={r.key} type="button" className="filter-chip" aria-pressed={rateFilter === r.key} disabled={unavailable}
                      title={unavailable ? `No ${r.key} rate offers for your profile` : undefined} onClick={() => update({ rateFilter: r.key })}>{r.label}</button>
                  );
                })}
              </div>
            </div>

            <div className="results__tools">
              <Segmented label="Sort offers by" value={sort} onChange={setSort} options={SORTS.map((s) => ({ value: s.key, label: s.label }))} />
              <p className="muted" style={{ fontSize: 13 }}>
                {filter === 'all' ? `${totalOffers} offer${totalOffers === 1 ? '' : 's'} found` : `${sorted.length} of ${totalOffers} offers match`}
                {locked ? ` · showing top ${offers.length}` : ''}
              </p>
            </div>

            {offers.length === 0 && (
              <div className="empty-state">
                <h2 style={{ fontSize: 20 }}>No lender can offer this loan yet</h2>
                <p className="muted">
                  {rateFilter !== 'all' ? `No ${rateFilter}-rate offers match. Try “All Rates”, a different tenure or a smaller amount.` : 'Try a longer tenure, a smaller amount, or check your income details.'}
                </p>
                <button type="button" className="btn btn--primary" onClick={() => navigate('/eligibility/loan-details')}>Change loan details</button>
              </div>
            )}
            {offers.length > 0 && sorted.length === 0 && (
              <div className="empty-state">
                <h2 style={{ fontSize: 20 }}>No offers match this filter</h2>
                <button type="button" className="btn btn--secondary" onClick={() => setFilter('all')}>Show all offers</button>
              </div>
            )}

            <div className="offers">
              {sorted.map((o) => {
                const insight = insightFor(o, best);
                const idx = offers.indexOf(o);
                const isCompared = compareKeys.includes(o.key);
                return (
                  <div className="offer-stack" key={o.key}>
                    <OfferCard offer={o} best={o === best && !o.partial} savings={o === best ? savings : 0} to={`/results/${idx}`}
                      compared={isCompared} compareDisabled={!isCompared && compareKeys.length >= MAX_COMPARE}
                      onCompare={(on) => toggleCompare(o.key, on)} onDetails={() => setDetails(o)} onReport={() => onReport(o)} />
                    {insight && <Note tone="amber">{insight}</Note>}
                  </div>
                );
              })}
              {locked && (
                <div className="offer-stack">
                  <div className="unlock-card">
                    <h3>{result.gate.lockedBankCount} more bank{result.gate.lockedBankCount === 1 ? '' : 's'} can lend to you</h3>
                    <p>Verify your phone number to see all {totalOffers} offers side by side. It’s free and won’t affect your credit score.</p>
                    <button type="button" className="btn btn--light" onClick={() => setShowUnlock({ reason: 'offers' })}>See all {totalOffers} offers</button>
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
      <CompareBar selected={compared} onRemove={(k) => toggleCompare(k, false)} onOpen={() => setShowCompare(true)} />
      {showCompare && compared.length >= 2 && <CompareModal selected={compared} onClose={() => setShowCompare(false)} />}
      {details && <OfferDetailsModal offer={details} loanCategory={app.loanCategory} sectorLabel={sectorLabelFor(details)} onClose={() => setDetails(null)} />}
      {showUnlock?.reason === 'offers' && <UnlockModal onClose={() => setShowUnlock(null)} />}
      {showUnlock?.reason === 'report' && (
        <UnlockModal title="Get your loan report" intro="Verify your phone number to download the full loan report with your amortization schedule. It’s free."
          onClose={() => setShowUnlock(null)} onUnlocked={(u) => { const o = showUnlock.offer; setShowUnlock(null); downloadReport(o, u.token); }} />
      )}
    </div>
  );
}
