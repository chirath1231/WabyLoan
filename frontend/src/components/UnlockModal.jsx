import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { leadProfile } from '../lib/loan';
import { Field, Note } from './ui';

/**
 * Phone verification that unlocks every offer (POST /api/leads/unlock/otp/send + /verify). The backend returns a
 * signed unlock token, which is then sent as X-Unlock-Token on the eligibility request.
 */
export function UnlockModal({ onClose, onUnlocked, title = 'See every offer', intro }) {
  const { app, setUnlock } = useApplication();
  const [step, setStep] = useState('details');
  const [form, setForm] = useState({ fullName: '', phone: '', email: '', code: '' });
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const firstInput = useRef(null);

  useEffect(() => {
    firstInput.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, step]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function sendCode(e) {
    e.preventDefault();
    setError('');
    if (!form.fullName.trim()) return setError('Please enter your full name.');
    setBusy(true);
    try {
      const r = await api.sendOtp(form.phone);
      setHint(r.hint || 'We sent a 6-digit code to your phone.');
      setStep('code');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await api.verifyOtp({ fullName: form.fullName, phone: form.phone, email: form.email || undefined, code: form.code, profile: leadProfile(app) });
      const unlock = { token: r.token, fullName: r.fullName };
      setUnlock(unlock);
      onUnlocked?.(unlock);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="unlock-title">
        <button type="button" className="icon-btn modal__close" aria-label="Close" onClick={onClose}>✕</button>
        <h2 id="unlock-title">{title}</h2>
        <p className="muted">{intro || 'Verify your phone number to see every bank’s offer. It’s free and doesn’t affect your credit score.'}</p>
        {step === 'details' ? (
          <form onSubmit={sendCode} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Field label="Full name" htmlFor="u-name">
              <div className="input"><input ref={firstInput} id="u-name" autoComplete="name" value={form.fullName} onChange={set('fullName')} required /></div>
            </Field>
            <Field label="Mobile number" htmlFor="u-phone">
              <div className="input"><input id="u-phone" type="tel" autoComplete="tel" placeholder="07X XXX XXXX" value={form.phone} onChange={set('phone')} required /></div>
            </Field>
            <Field label="Email" hint="Optional" htmlFor="u-email">
              <div className="input"><input id="u-email" type="email" autoComplete="email" value={form.email} onChange={set('email')} /></div>
            </Field>
            {error && <Note tone="red">{error}</Note>}
            <button className="btn btn--primary btn--block" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
          </form>
        ) : (
          <form onSubmit={verify} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {hint && <Note tone="blue">{hint}</Note>}
            <Field label="Verification code" htmlFor="u-code">
              <div className="input"><input ref={firstInput} id="u-code" inputMode="numeric" autoComplete="one-time-code" value={form.code} onChange={set('code')} required /></div>
            </Field>
            {error && <Note tone="red">{error}</Note>}
            <button className="btn btn--primary btn--block" disabled={busy}>{busy ? 'Checking…' : 'Verify & continue'}</button>
            <button type="button" className="btn btn--secondary btn--block" onClick={() => { setStep('details'); setError(''); }}>Change number</button>
          </form>
        )}
      </div>
    </div>
  );
}
