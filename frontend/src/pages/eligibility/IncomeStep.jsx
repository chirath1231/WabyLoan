import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { useApplication } from '../../context/ApplicationContext';
import { Field, Icon, MoneyInput, Note, Segmented, Spinner } from '../../components/ui';
import { formatLKR, formatNumber, parseMoney } from '../../lib/format';
import { incomeTotals, newIncomeItem } from '../../lib/loan';
import { EligibilityLayout } from './EligibilityLayout';

/** Self-employed applicants and business / pension loans declare one monthly figure instead of a payslip. */
export const usesSimpleIncome = (app) => app.sector === 'self_employed' || app.loanCategory === 'business' || app.loanCategory === 'pension';

function simpleIncomeLabel(app) {
  if (app.loanCategory === 'business') return 'Average monthly business revenue';
  if (app.loanCategory === 'pension') return 'Monthly pension';
  return 'Average monthly income';
}

function IncomeLine({ item, editable, onChange, onRemove }) {
  const neg = item.type === 'deduction';
  return (
    <div className={`payslip__line ${item.checked ? '' : 'is-off'}`}>
      <label>
        <input type="checkbox" className="checkbox" checked={item.checked} onChange={(e) => onChange({ checked: e.target.checked })}
          aria-label={`Count ${item.label || 'this line'} as monthly`} />
        {editable && !item.fixed
          ? <input type="text" value={item.label} placeholder={neg ? 'Deduction name' : 'Allowance name'} onChange={(e) => onChange({ label: e.target.value })} />
          : <span>{item.label}</span>}
      </label>
      {item.fixed && !editable && <Icon name="icon-lock" size={13} alt="Fixed every month" />}
      <span className={`amount ${neg && item.checked ? 'neg' : ''}`}>
        {editable
          ? <>{neg ? '− ' : '+ '}<input inputMode="numeric" aria-label={`${item.label || 'Line'} amount`} value={item.amount ? formatNumber(item.amount) : ''} placeholder="0"
              onChange={(e) => onChange({ amount: parseMoney(e.target.value) })} /></>
          : `${neg ? '− ' : '+ '}${formatNumber(item.amount)}`}
      </span>
      {editable && !item.fixed && <button type="button" className="icon-btn" aria-label={`Remove ${item.label || 'line'}`} onClick={onRemove}>✕</button>}
    </div>
  );
}

export default function IncomeStep() {
  const { app, update } = useApplication();
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const [upload, setUpload] = useState({ busy: false, error: '', over: false });
  const [error, setError] = useState('');
  const totals = incomeTotals(app);
  const simple = usesSimpleIncome(app);
  const showLines = app.incomeMode === 'manual' || app.payslip;

  const setItem = (id, patch) => update((a) => ({ incomeItems: a.incomeItems.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  const removeItem = (id) => update((a) => ({ incomeItems: a.incomeItems.filter((i) => i.id !== id) }));
  const addItem = (type) => update((a) => ({ incomeItems: [...a.incomeItems, newIncomeItem('', 0, type)] }));

  async function readPayslip(file) {
    if (!file) return;
    setUpload({ busy: true, error: '', over: false });
    try {
      const r = await api.extractPayslip(file);
      const items = r.items.length ? r.items.map((i) => newIncomeItem(i.label, i.amount, i.type, { fixed: i.fixed }))
        : [newIncomeItem('Basic salary', r.basicSalary, 'earning', { fixed: true })];
      update({
        incomeItems: items,
        payslip: { payPeriod: r.payPeriod, employeeName: r.employeeName, designation: r.designation },
        ...(r.employerName && !app.employerName ? { employerName: r.employerName } : {}),
        ...(r.otherIncome != null ? { otherIncomeMonthly: r.otherIncome } : {}),
      });
      setUpload({ busy: false, error: '', over: false });
    } catch (e) {
      setUpload({ busy: false, error: e.message, over: false });
    }
  }

  const next = () => {
    if (!(totals.gross > 0)) return setError(simple ? 'Enter your monthly income.' : 'Add your basic salary (or upload a payslip) to continue.');
    if (totals.net <= 0) return setError('Your deductions are more than your earnings. Untick anything that isn’t paid every month.');
    setError('');
    navigate('/eligibility/loan-details');
  };

  return (
    <EligibilityLayout
      step={2}
      title="Your income"
      subtitle="Banks lend based on what you earn every month."
      onBack={() => navigate('/eligibility/about-you')}
      backLabel="Back"
      onNext={next}
      nextLabel="Continue to loan details"
    >
      {simple ? (
        <Field label={simpleIncomeLabel(app)} htmlFor="simple-income">
          <MoneyInput id="simple-income" value={totals.gross}
            onChange={(v) => update({ incomeItems: [newIncomeItem(simpleIncomeLabel(app), v, 'earning', { fixed: true })], payslip: null })} />
        </Field>
      ) : (
        <>
          <Segmented label="How do you want to add your income?" value={app.incomeMode}
            onChange={(v) => update({ incomeMode: v })}
            options={[{ value: 'upload', label: 'Upload payslip', icon: 'icon-upload' }, { value: 'manual', label: 'Enter manually', icon: 'icon-file' }]} />

          {app.incomeMode === 'upload' && (
            <>
              <div
                className={`dropzone ${upload.over ? 'is-over' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => fileRef.current?.click()}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setUpload((u) => ({ ...u, over: true })); }}
                onDragLeave={() => setUpload((u) => ({ ...u, over: false }))}
                onDrop={(e) => { e.preventDefault(); readPayslip(e.dataTransfer.files[0]); }}
              >
                {upload.busy ? <><Spinner label="Reading payslip" /><span>Reading your payslip…</span></> : (
                  <>
                    <Icon name="icon-upload" size={22} />
                    <strong>{app.payslip ? 'Upload a different payslip' : 'Drop your latest payslip here, or click to choose'}</strong>
                    <span className="muted" style={{ fontSize: 13 }}>Photo or PDF, up to 8 MB</span>
                  </>
                )}
                <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => readPayslip(e.target.files[0])} />
              </div>
              {upload.error && <Note tone="red">{upload.error} You can also enter your income manually.</Note>}
            </>
          )}

          {showLines && (
            <div className="payslip">
              {app.incomeMode === 'upload' && app.payslip && (
                <div className="payslip__head">
                  <span className="payslip__ok"><Icon name="icon-check-green" /></span>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>Payslip read{app.payslip.payPeriod ? ` · ${app.payslip.payPeriod}` : ''}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{[app.payslip.employeeName, app.payslip.designation].filter(Boolean).join(' · ')}</div>
                  </div>
                </div>
              )}
              <p className="muted" style={{ fontSize: 12 }}>
                {app.incomeMode === 'manual' ? 'Add your salary, allowances and deductions as they appear on your payslip.' : 'Untick anything that isn’t paid every month.'}
              </p>
              {app.incomeItems.map((item) => (
                <IncomeLine key={item.id} item={item} editable={app.incomeMode === 'manual'} onChange={(p) => setItem(item.id, p)} onRemove={() => removeItem(item.id)} />
              ))}
              {app.incomeMode === 'manual' && (
                <div className="payslip__add">
                  <button type="button" onClick={() => addItem('earning')}>+ Allowance</button>
                  <button type="button" onClick={() => addItem('deduction')}>+ Deduction</button>
                </div>
              )}
            </div>
          )}

          {showLines && (
            <div className="totals">
              <div><small>Gross</small><strong>{formatLKR(totals.gross)}</strong></div>
              <div><small>Deductions</small><strong style={{ color: 'var(--danger)' }}>{formatLKR(totals.deductions)}</strong></div>
              <div><small>Net / month</small><strong style={{ color: 'var(--blue)' }}>{formatLKR(totals.net)}</strong></div>
            </div>
          )}
        </>
      )}

      <div className="field-row">
        <Field label="Average monthly overtime" hint="Optional" htmlFor="ot">
          <MoneyInput id="ot" value={app.otMonthlyAverage} onChange={(v) => update({ otMonthlyAverage: v })} />
        </Field>
        <Field label="Other monthly income" hint="Optional" htmlFor="other">
          <MoneyInput id="other" value={app.otherIncomeMonthly} onChange={(v) => update({ otherIncomeMonthly: v })} />
        </Field>
      </div>

      {error && <Note tone="red">{error}</Note>}
      <Note tone="green">Your payslip is only used to check eligibility. It’s never stored or shared without your consent.</Note>
    </EligibilityLayout>
  );
}
