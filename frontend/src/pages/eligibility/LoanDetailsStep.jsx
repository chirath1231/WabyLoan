import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApplication } from '../../context/ApplicationContext';
import { Chip, Field, Icon, MoneyInput, Note, NumberInput, Segmented, ToggleCard } from '../../components/ui';
import { IMAGES } from '../../lib/icons';
import { formatLKR } from '../../lib/format';
import { LEGAL_FEE_CAP, LEGAL_FEE_PCT, legalFeeEstimate, requestedAmount, termOptions, yearsToRetirement } from '../../lib/loan';
import { EligibilityLayout } from './EligibilityLayout';

export function validateLoanDetails(app) {
  const e = {};
  if (app.loanCategory === 'housing' && !(app.propertyValue > 0)) e.asset = 'Enter the property value.';
  if (app.loanCategory === 'vehicle') {
    if (!(app.vehicleValuation > 0)) e.asset = 'Enter the vehicle’s value.';
    const age = new Date().getFullYear() - Number(app.vehicleYear);
    if (!(app.vehicleYear >= 1980) || age < 0) e.vehicleYear = 'Enter the year of manufacture.';
    else if (age > 15) e.vehicleYear = 'Lenders don’t lease vehicles older than 15 years.';
  }
  if (!['housing', 'vehicle'].includes(app.loanCategory) && !(app.loanAmount > 0)) e.asset = 'Enter how much you need.';
  if (app.hasObligations && app.settleExistingLoans && !(app.existingLoanBalance > 0)) e.balance = 'Enter the balance to settle.';
  return e;
}

function DownPayment({ value, pct, onChange, min, max }) {
  return (
    <Field label="Down payment" hint={`${pct}% · ${formatLKR((Number(value) || 0) * pct / 100)}`} htmlFor="dp">
      <div className="slider-card">
        <input id="dp" type="range" min={min} max={max} step={5} value={pct} onChange={(e) => onChange(Number(e.target.value))} />
        <div className="slider-card__scale"><span>{min}%</span><span>{max}%</span></div>
      </div>
    </Field>
  );
}

export default function LoanDetailsStep() {
  const { app, update } = useApplication();
  const navigate = useNavigate();
  const [errors, setErrors] = useState({});
  const maxYears = yearsToRetirement(app);
  const terms = termOptions(app.loanCategory);
  const housing = app.loanCategory === 'housing';
  const vehicle = app.loanCategory === 'vehicle';
  const titleType = housing ? 'Home loan details' : vehicle ? 'Vehicle leasing details' : 'Loan details';

  const next = () => {
    const e = validateLoanDetails(app);
    setErrors(e);
    if (Object.keys(e).length === 0) navigate('/results');
  };

  return (
    <EligibilityLayout
      step={3}
      title={titleType}
      subtitle={housing ? 'Tell us about the home and any loans you already pay.' : 'Tell us what you need and any loans you already pay.'}
      onBack={() => navigate('/eligibility/income')}
      backLabel="Back"
      onNext={next}
      nextLabel="See eligible banks"
      extraCard={(
        <div className="card side-card">
          <img src={IMAGES['guide-piggy']} alt="" style={{ height: 150 }} />
          <div className="side-card__body" style={{ gap: 10 }}>
            <h3 style={{ fontSize: 16 }}>{housing || vehicle ? 'Saving for a down payment?' : 'Borrow only what you need'}</h3>
            <p className="muted" style={{ fontSize: 13.5, lineHeight: '20px' }}>
              {housing || vehicle ? 'A bigger down payment can cut your total interest by hundreds of thousands.' : 'A smaller amount or shorter period lowers the total you repay.'}
            </p>
          </div>
        </div>
      )}
    >
      {housing && (
        <div className="field-row">
          <Field label="Property value" htmlFor="pv" error={errors.asset}>
            <MoneyInput id="pv" value={app.propertyValue} onChange={(v) => update({ propertyValue: v })} />
          </Field>
          <DownPayment value={app.propertyValue} pct={app.housingDownPaymentPct} min={10} max={50} onChange={(v) => update({ housingDownPaymentPct: v })} />
        </div>
      )}
      {vehicle && (
        <>
          <div className="field-row">
            <Field label="Vehicle value" htmlFor="vv" error={errors.asset}>
              <MoneyInput id="vv" value={app.vehicleValuation} onChange={(v) => update({ vehicleValuation: v })} />
            </Field>
            <Field label="Year of manufacture" htmlFor="vy" error={errors.vehicleYear}>
              <NumberInput id="vy" value={app.vehicleYear} min={1980} max={new Date().getFullYear()} onChange={(v) => update({ vehicleYear: v })} />
            </Field>
          </div>
          <DownPayment value={app.vehicleValuation} pct={app.vehicleDownPaymentPct} min={10} max={60} onChange={(v) => update({ vehicleDownPaymentPct: v })} />
        </>
      )}
      {!housing && !vehicle && (
        <Field label="How much do you need?" htmlFor="amt" error={errors.asset}>
          <MoneyInput id="amt" value={app.loanAmount} onChange={(v) => update({ loanAmount: v })} />
        </Field>
      )}
      {(housing || vehicle) && requestedAmount(app) > 0 && (
        <p className="muted" style={{ fontSize: 13 }}>You’d borrow <strong style={{ color: 'var(--ink)' }}>{formatLKR(requestedAmount(app))}</strong>.</p>
      )}

      <Field label="Repayment period" hint={`${app.termYears * 12} months`}>
        <div className="chips" role="group" aria-label="Repayment period">
          {terms.map((y) => (
            <Chip key={y} selected={app.termYears === y} disabled={y > maxYears} title={y > maxYears ? `Past your retirement age (max ${maxYears} years)` : undefined}
              onClick={() => update({ termYears: y })}>{y} {y === 1 ? 'year' : 'years'}</Chip>
          ))}
        </div>
      </Field>
      {app.termYears > maxYears && <Note tone="amber">This period runs past your retirement age, so most banks won’t offer it. Choose {maxYears} years or less.</Note>}

      {housing && app.propertyValue > 0 && (
        <Note tone="blue">Estimated legal &amp; valuation fee: {formatLKR(legalFeeEstimate(app.propertyValue))} ({LEGAL_FEE_PCT}% of property value, capped at {formatLKR(LEGAL_FEE_CAP)}).</Note>
      )}

      <div className="field-row">
        <Field label="Do you pay any loans or credit cards now?">
          <Segmented label="Existing loans" value={app.hasObligations} onChange={(v) => update({ hasObligations: v })}
            options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} />
        </Field>
        {app.hasObligations && (
          <Field label="Total monthly loan & card payments" htmlFor="obl">
            <MoneyInput id="obl" value={app.existingObligations} onChange={(v) => update({ existingObligations: v })} />
          </Field>
        )}
      </div>

      {app.hasObligations && (
        <ToggleCard title="Settle these with the new loan" description="We’ll show what you have left after paying them off."
          checked={app.settleExistingLoans} onChange={(v) => update({ settleExistingLoans: v })}>
          <div style={{ maxWidth: 340 }}>
            <Field label={<span className="field__sublabel">Outstanding balance to settle</span>} htmlFor="bal" error={errors.balance}>
              <MoneyInput id="bal" value={app.existingLoanBalance} onChange={(v) => update({ existingLoanBalance: v })} />
            </Field>
          </div>
        </ToggleCard>
      )}
      <p className="muted" style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center' }}><Icon name="icon-shield-green-14" size={14} /> We check every lender at once. Nothing is sent to a bank until you choose to apply.</p>
    </EligibilityLayout>
  );
}
