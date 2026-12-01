import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { Footer, Navbar, useStartWith } from '../components/SiteChrome';
import { Avatar, Icon } from '../components/ui';
import { IMAGES } from '../lib/icons';
import { formatLKR, formatNumber, formatRate, initials } from '../lib/format';
import { buildEvaluateBody, defaultApplication, newIncomeItem, shapeOffers } from '../lib/loan';

const CATEGORY_CARDS = [
  { code: 'housing', title: 'Home loans', text: 'Buy, build or renovate with the lowest-cost mortgages.', image: 'home-loans' },
  { code: 'vehicle', title: 'Vehicle loans', text: 'New or reconditioned vehicles, compared by total cost.', image: 'vehicle-loans' },
  { code: 'education', title: 'Education loans', text: 'Local and overseas study with flexible grace periods.', image: 'education-loans' },
  { code: 'business', title: 'Business loans', text: 'Working capital and equipment finance for SMEs.', image: 'business-loans' },
];

const GUIDES = [
  { tag: 'Home loans · 5 min read', title: 'First home? Your housing loan checklist', text: 'Documents, valuation and fees to prepare before you apply.', image: 'guide-housing' },
  { tag: 'Fees · 4 min read', title: 'The hidden charges that make “cheap” loans expensive', text: 'Processing fees, insurance and early settlement penalties explained.', image: 'guide-atm' },
  { tag: 'Saving · 3 min read', title: 'How a bigger down payment cuts your total cost', text: 'Saving 10% more upfront can save you hundreds of thousands in interest.', image: 'guide-piggy' },
];

// Placeholder marketing content from the design — replace with real, consented customer stories before launch.
const TESTIMONIALS = [
  { quote: 'The bank with the lowest rate wasn’t the cheapest once fees were added. WabyLoan showed me the real numbers in minutes.', saved: 214000, name: 'Dilani Perera', role: 'Home loan borrower', image: 'avatar-1' },
  { quote: 'I compared six lenders side by side and knew exactly what I’d repay each month before I even applied.', saved: 96500, name: 'Ravindu Silva', role: 'Vehicle loan borrower', image: 'avatar-2' },
  { quote: 'Clear, honest and fast. The document checklist alone saved me two trips to the bank.', saved: 158000, name: 'Ayesha Mohamed', role: 'Business loan borrower', image: 'avatar-3' },
];

/** The example used for the live rates table: LKR 2.5M personal loan over 5 years, private-sector salary. */
const EXAMPLE = {
  ...defaultApplication(),
  loanCategory: 'personal', sector: 'private', occupation: 'general', age: 35, termYears: 5, loanAmount: 2500000,
  incomeItems: [newIncomeItem('Basic salary', 350000, 'earning')],
};

function useBanks() {
  const [banks, setBanks] = useState([]);
  useEffect(() => { api.banks().then((b) => Array.isArray(b) && setBanks(b)).catch(() => {}); }, []);
  return banks;
}

function useExampleRates() {
  const [state, setState] = useState({ loading: true, offers: [], locked: [], error: null });
  useEffect(() => {
    api.evaluate(buildEvaluateBody(EXAMPLE))
      .then((r) => { const s = shapeOffers(r.eligible, EXAMPLE); setState({ loading: false, ...s, error: null }); })
      .catch((e) => setState({ loading: false, offers: [], locked: [], error: e.message }));
  }, []);
  return state;
}

function QuickCompare({ lenders }) {
  const { master } = useApplication();
  const start = useStartWith();
  const enabled = master.loanCategories.filter((c) => c.IsEnabled);
  const cats = enabled.length ? enabled : [{ Code: 'personal', Label: 'Personal Loan' }];
  const [form, setForm] = useState({ loanCategory: 'personal', amount: 2500000, term: 5 });
  return (
    <form className="quick-compare" onSubmit={(e) => {
      e.preventDefault();
      const extra = { termYears: form.term };
      if (form.loanCategory === 'housing') extra.propertyValue = Math.round(form.amount / 0.8);
      else if (form.loanCategory === 'vehicle') extra.vehicleValuation = Math.round(form.amount / 0.7);
      else extra.loanAmount = form.amount;
      start(form.loanCategory, extra);
    }}>
      <div className="quick-compare__fields">
        <div className="qc-field">
          <label htmlFor="qc-type">Loan type</label>
          <select id="qc-type" value={form.loanCategory} onChange={(e) => setForm({ ...form, loanCategory: e.target.value })}>
            {cats.map((c) => <option key={c.Code} value={c.Code}>{c.Label}</option>)}
          </select>
          <Icon name="icon-chevron-down" size={16} />
        </div>
        <div className="qc-field">
          <label htmlFor="qc-amount">Amount</label>
          <select id="qc-amount" value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}>
            {[500000, 1000000, 2500000, 5000000, 10000000, 20000000].map((a) => <option key={a} value={a}>{formatLKR(a)}</option>)}
          </select>
          <Icon name="icon-chevron-down" size={16} />
        </div>
        <div className="qc-field">
          <label htmlFor="qc-term">Repay over</label>
          <select id="qc-term" value={form.term} onChange={(e) => setForm({ ...form, term: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5, 7, 10, 15, 20, 25, 30].map((y) => <option key={y} value={y}>{y} year{y > 1 ? 's' : ''}</option>)}
          </select>
          <Icon name="icon-chevron-down" size={16} />
        </div>
      </div>
      <button className="btn btn--primary btn--block">
        Compare {lenders ? `${lenders} lenders` : 'loans'} <Icon name="icon-arrow-white" size={18} />
      </button>
    </form>
  );
}

function RatesTable() {
  const start = useStartWith();
  const { loading, offers, locked, error } = useExampleRates();
  const rows = [...offers, ...locked].slice(0, 5);
  return (
    <div className="rates-table">
      <table>
        <thead>
          <tr><th>Lender</th><th>Interest rate</th><th>Processing fee</th><th>Monthly EMI</th><th>Total repayable</th><th><span className="visually-hidden">Action</span></th></tr>
        </thead>
        <tbody>
          {loading && <tr><td colSpan={6} className="rates-empty">Loading today’s rates…</td></tr>}
          {!loading && (error || rows.length === 0) && (
            <tr><td colSpan={6} className="rates-empty">{error ? 'Live rates are unavailable right now.' : 'No offers for this example right now.'}</td></tr>
          )}
          {rows.map((o, i) => (
            <tr key={o.key || `locked-${o.bankId}`} className={i === 0 && !o.locked ? 'is-best' : undefined}>
              <td>
                <div className="lender-cell">
                  <Avatar logoUrl={o.bankLogoUrl} initials={initials(o.bankName)} />
                  <div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
                      {o.bankName} {i === 0 && !o.locked && <span className="pill-green" style={{ fontSize: 11, padding: '3px 8px' }}>Best match</span>}
                    </div>
                    <div className="muted" style={{ fontSize: 13 }}>{o.locked ? 'Check eligibility to see this offer' : o.productName}</div>
                  </div>
                </div>
              </td>
              <td style={{ fontWeight: 600 }}>{o.locked ? '—' : formatRate(o.rate)}</td>
              <td>{o.locked ? '—' : formatLKR(o.fees)}</td>
              <td>{o.locked ? '—' : formatLKR(o.monthlyEmi)}</td>
              <td style={{ fontWeight: 700, color: i === 0 && !o.locked ? 'var(--green)' : undefined }}>{o.locked ? '—' : formatLKR(o.totalRepayable)}</td>
              <td style={{ textAlign: 'right' }}>
                <button type="button" className={i === 0 && !o.locked ? 'btn btn--primary btn--pill' : 'btn btn--ghost-pill'} style={i === 0 && !o.locked ? { padding: '10px 18px' } : undefined}
                  onClick={() => start('personal', { loanAmount: 2500000, termYears: 5 })}>View offer</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function LandingPage() {
  const { master } = useApplication();
  const start = useStartWith();
  const banks = useBanks();
  const lenders = banks.length || null;
  const enabledCodes = useMemo(() => new Set(master.loanCategories.filter((c) => c.IsEnabled).map((c) => c.Code)), [master.loanCategories]);
  const lendersText = lenders ? `${lenders}` : 'leading';

  return (
    <>
      <Navbar />
      <main>
        <section className="hero">
          <div className="container hero__grid">
            <div className="hero__copy">
              <span className="hero__badge"><Icon name="icon-shield-blue" size={14} /> Independent · 100% free · No credit impact</span>
              <h1 className="hero__title">Find the loan that costs you the least.</h1>
              <p className="hero__lead">We compare {lendersText} banks and finance companies on the total amount you’ll repay — interest, fees and charges included — so the cheapest loan is always on top.</p>
              <QuickCompare lenders={lenders} />
              <div className="social-proof">
                <div className="avatars" aria-hidden="true">
                  <span style={{ background: '#f6c6a8' }}>DP</span>
                  <span style={{ background: '#b9d3f8' }}>RS</span>
                  <span style={{ background: '#c8e9d6' }}>AM</span>
                  <span style={{ background: 'var(--blue)', color: '#fff' }}>+</span>
                </div>
                <div>
                  <div className="stars">{[0, 1, 2, 3, 4].map((i) => <Icon key={i} name="icon-star-gold-14" size={14} />)}&nbsp; 4.8/5</div>
                  <p className="muted" style={{ fontSize: 13 }}>from 120,000+ borrowers</p>
                </div>
              </div>
            </div>
            <div className="hero__visual">
              <img className="hero__photo" src={IMAGES.hero} alt="Keys to a new home being handed over" />
              <div className="float-card">
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600 }}>
                  <span className="pill-green">Best match</span> Ranked by total cost
                </div>
                <div className="float-card__stats">
                  <div><small>Example loan</small><strong>LKR 2,500,000</strong></div>
                  <div><small>Repay over</small><strong style={{ color: 'var(--green)' }}>5 years</strong></div>
                </div>
              </div>
              <div className="float-chip"><span><Icon name="icon-check-green-14" size={14} /></span> No impact on your credit score</div>
            </div>
          </div>
        </section>

        <section className="lenders">
          <div className="container">
            <p>Compare offers from {lendersText} banks and finance companies</p>
            {banks.length > 0 && (
              <div className="lenders__row">{banks.slice(0, 6).map((b) => <span key={b.BankId}>{b.Name}</span>)}</div>
            )}
          </div>
        </section>

        <section className="section" id="loan-types">
          <div className="container">
            <div className="section__head">
              <div><span className="eyebrow">Loan types</span><h2 className="section-title">A loan for every plan</h2></div>
              <button type="button" className="link-arrow" onClick={() => start()}>View all loan types <Icon name="icon-arrow-blue-16" size={16} /></button>
            </div>
            <div className="grid-4">
              {CATEGORY_CARDS.map((c) => {
                const open = enabledCodes.size === 0 || enabledCodes.has(c.code);
                return (
                  <button key={c.code} type="button" className="cat-card" disabled={!open} onClick={() => start(c.code)} style={!open ? { cursor: 'default' } : undefined}>
                    <img src={IMAGES[c.image]} alt="" loading="lazy" />
                    <div className="cat-card__body">
                      <h3>{c.title}</h3>
                      <p>{c.text}</p>
                      <div className="cat-card__foot">
                        <span className={open ? 'pill-blue' : 'pill-grey'}>{open ? 'Compare now' : 'Coming soon'}</span>
                        {open && <Icon name="icon-arrow-blue-18" size={18} />}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="section section--tint" id="how-it-works">
          <div className="container how">
            <img src={IMAGES.documents} alt="A borrower signing loan documents" loading="lazy" />
            <div className="how__copy">
              <span className="eyebrow">How it works</span>
              <h2 className="section-title">Three steps to your cheapest loan</h2>
              {[
                ['Tell us what you need', 'Loan type, amount, repayment period and income. It takes about a minute.'],
                ['We calculate the true cost', 'Every offer is ranked by total repayable — interest plus processing, documentation and insurance fees.'],
                ['Apply with confidence', 'Pick your match, see exactly which documents you need, and apply online.'],
              ].map(([t, d], i) => (
                <div className="how__step" key={t}>
                  <span className="how__num">{i + 1}</span>
                  <div><h3>{t}</h3><p>{d}</p></div>
                </div>
              ))}
              <button type="button" className="btn btn--primary btn--pill-lg" onClick={() => start()}>Start comparing</button>
            </div>
          </div>
        </section>

        <section className="section" id="rates">
          <div className="container">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 32 }}>
              <span className="eyebrow">Live rates · updated today</span>
              <h2 className="section-title">Today’s lowest-cost personal loans</h2>
              <p className="muted" style={{ fontSize: 16 }}>Example: {formatLKR(2500000)} over 5 years for a private-sector employee earning {formatLKR(350000)} a month, ranked by total amount repayable</p>
            </div>
            <RatesTable />
          </div>
        </section>

        <section className="section section--tint">
          <div className="container">
            <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 40 }}>
              <span className="eyebrow">Real savings</span>
              <h2 className="section-title">Borrowers who paid less with WabyLoan</h2>
            </div>
            <div className="grid-3">
              {TESTIMONIALS.map((t) => (
                <figure className="testimonial" key={t.name} style={{ margin: 0 }}>
                  <div className="stars" aria-label="5 out of 5 stars">{[0, 1, 2, 3, 4].map((i) => <Icon key={i} name="icon-star-gold-16" size={16} />)}</div>
                  <blockquote>“{t.quote}”</blockquote>
                  <span className="badge-green">Saved LKR {formatNumber(t.saved)}</span>
                  <figcaption className="testimonial__who">
                    <img src={IMAGES[t.image]} alt="" />
                    <div><div style={{ fontWeight: 600, fontSize: 15 }}>{t.name}</div><div className="muted" style={{ fontSize: 13 }}>{t.role}</div></div>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <section className="section" id="guides">
          <div className="container">
            <div className="section__head">
              <div><span className="eyebrow">Loan guides</span><h2 className="section-title">Borrow smarter</h2></div>
              <a className="link-arrow" href="#guides">All guides <Icon name="icon-arrow-blue-16" size={16} /></a>
            </div>
            <div className="grid-3">
              {GUIDES.map((g) => (
                <article className="card guide-card" key={g.title}>
                  <img src={IMAGES[g.image]} alt="" loading="lazy" />
                  <div className="guide-card__body">
                    <small>{g.tag}</small>
                    <h3>{g.title}</h3>
                    <p>{g.text}</p>
                    <span className="link-arrow" style={{ fontSize: 14, paddingTop: 6 }}>Read guide <Icon name="icon-arrow-blue-14" size={14} /></span>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="section" style={{ paddingTop: 0 }}>
          <div className="container">
            <div className="cta">
              <div>
                <h2>Stop overpaying on your next loan.</h2>
                <p>It’s free, it takes a minute, and checking offers never affects your credit score.</p>
                <div className="cta__actions">
                  <button type="button" className="btn btn--light btn--pill-lg" onClick={() => start()}>Compare loans now</button>
                  <a className="btn btn--outline-light btn--pill-lg" href="#how-it-works">How it works</a>
                </div>
              </div>
              <img src={IMAGES['guide-piggy']} alt="" loading="lazy" />
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}

