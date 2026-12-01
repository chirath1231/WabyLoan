import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApplication } from '../../context/ApplicationContext';
import { Chip, Field, Icon, MoneyInput, Note, NumberInput, ToggleCard } from '../../components/ui';
import { GENDERS, loanTypeShort, yearsToRetirement } from '../../lib/loan';
import { EligibilityLayout } from './EligibilityLayout';

export function validateAboutYou(app, master) {
  const errors = {};
  const cat = master.loanCategories.find((c) => c.Code === app.loanCategory);
  if (!cat || !cat.IsEnabled) errors.loanCategory = 'Choose a loan type that’s open for applications.';
  if (!app.sector) errors.sector = 'Choose your employment sector.';
  if (!app.occupation) errors.occupation = 'Choose your occupation.';
  if (!(app.age >= 18 && app.age <= 75)) errors.age = 'Enter an age between 18 and 75.';
  if (!(app.retirementAge > app.age)) errors.retirementAge = 'Retirement age must be above your age.';
  if (app.loanCategory === 'housing' && app.jointApplicant && !(app.coApplicantIncome > 0)) errors.coApplicantIncome = 'Enter the co-applicant’s monthly income.';
  return errors;
}

export default function AboutYouStep() {
  const { app, update, master } = useApplication();
  const navigate = useNavigate();
  const [errors, setErrors] = useState({});
  const occupation = master.occupations.find((o) => o.Code === app.occupation);
  const years = yearsToRetirement(app);

  const next = () => {
    const e = validateAboutYou(app, master);
    setErrors(e);
    if (Object.keys(e).length === 0) navigate('/eligibility/income');
  };

  return (
    <EligibilityLayout
      step={1}
      title="About you"
      subtitle="Your job and age decide which banks and how long you can borrow."
      onBack={() => navigate('/')}
      backLabel="Back to home"
      onNext={next}
      nextLabel="Continue to income"
    >
      {master.error && <Note tone="red">Couldn’t load loan types and occupations: {master.error}. Is the backend running?</Note>}

      <Field label="What is the loan for?" error={errors.loanCategory}>
        <div className="chips" role="group" aria-label="Loan type">
          {master.loanCategories.map((c) => (
            <Chip key={c.Code} selected={app.loanCategory === c.Code} disabled={!c.IsEnabled} title={c.IsEnabled ? c.Description : 'Coming soon'}
              onClick={() => update({ loanCategory: c.Code, termYears: c.Code === 'housing' ? 20 : 5 })}>
              {loanTypeShort(c.Code, c.Label)}{!c.IsEnabled && ' · soon'}
            </Chip>
          ))}
        </div>
      </Field>

      <Field label="Employment sector" error={errors.sector}>
        <div className="options" role="group" aria-label="Employment sector">
          {master.sectors.map((s) => (
            <button key={s.Code} type="button" className="option" aria-pressed={app.sector === s.Code} onClick={() => update({ sector: s.Code })}>{s.Label}</button>
          ))}
        </div>
      </Field>

      <div className="field-row">
        <Field label="Occupation" htmlFor="occupation" error={errors.occupation}>
          <div className="input">
            <select id="occupation" value={app.occupation} onChange={(e) => update({ occupation: e.target.value })}>
              <option value="" disabled>Select your occupation</option>
              {master.occupations.map((o) => <option key={o.Code} value={o.Code}>{o.Label}</option>)}
            </select>
            <Icon name="icon-chevron-select" size={18} />
          </div>
          {occupation?.IsSpecialScheme && occupation.Code !== 'general' && (
            <span className="badge-green"><Icon name="icon-star-green-12" size={12} /> You may qualify for professional rates</span>
          )}
        </Field>
        <Field label="Gender" hint="Optional">
          <div className="chips" role="group" aria-label="Gender">
            {GENDERS.map((g) => <Chip key={g.label} selected={app.gender === g.value} onClick={() => update({ gender: g.value })}>{g.label}</Chip>)}
          </div>
        </Field>
      </div>

      <div className="field-row">
        <Field label="Your age" htmlFor="age" error={errors.age}>
          <NumberInput id="age" value={app.age} min={18} max={75} suffix="years" onChange={(v) => update({ age: v })} />
        </Field>
        <Field label="Expected retirement age" htmlFor="retire" error={errors.retirementAge}>
          <NumberInput id="retire" value={app.retirementAge} min={40} max={80} suffix="years" onChange={(v) => update({ retirementAge: v })} />
        </Field>
      </div>
      {years > 0 && <Note tone="blue">Based on your age, banks can lend to you for up to {years} years.</Note>}

      <div className="field-row">
        <Field label="Employer name" hint="Optional" htmlFor="employer">
          <div className="input"><input id="employer" autoComplete="organization" placeholder="e.g. Zenith Logistics (Pvt) Ltd" value={app.employerName} onChange={(e) => update({ employerName: e.target.value })} /></div>
        </Field>
        <Field label="Time in current job" hint="Optional" htmlFor="tenure">
          <NumberInput id="tenure" value={app.employmentMonths} min={0} suffix="months" placeholder="0" onChange={(v) => update({ employmentMonths: v })} />
        </Field>
      </div>

      {app.loanCategory === 'housing' && (
        <ToggleCard title="Add a joint applicant" description="Combine a co-applicant's income to borrow more on a home loan."
          checked={app.jointApplicant} onChange={(v) => update({ jointApplicant: v })}>
          <div style={{ maxWidth: 340 }}>
            <Field label={<span className="field__sublabel">Co-applicant's monthly income</span>} htmlFor="coinc" error={errors.coApplicantIncome}>
              <MoneyInput id="coinc" value={app.coApplicantIncome} onChange={(v) => update({ coApplicantIncome: v })} />
            </Field>
          </div>
        </ToggleCard>
      )}
    </EligibilityLayout>
  );
}
