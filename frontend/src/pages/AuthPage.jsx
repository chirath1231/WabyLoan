import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Footer, Navbar } from '../components/SiteChrome';
import { GoogleButton } from '../components/GoogleButton';

/** Customer sign in (mode="signin") and registration (mode="register"). */
export default function AuthPage({ mode }) {
  const isRegister = mode === 'register';
  const { customer, setSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const back = location.state?.from || '/';
  // ?next=/admin/ — a page outside this app (the admin console) that sent the visitor here to sign in.
  // Same-site paths only, so the parameter can't be used to bounce people to another site.
  const nextParam = new URLSearchParams(location.search).get('next') || '';
  const next = /^\/(?![/\\])/.test(nextParam) ? nextParam : '';

  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleClientId, setGoogleClientId] = useState(null);

  useEffect(() => {
    api.customerConfig().then((c) => setGoogleClientId(c?.googleClientId || null), () => {});
  }, []);

  useEffect(() => {
    if (!customer) return;
    if (next) window.location.replace(next);   // full page load: /admin/ is not a route of this app
    else navigate(back, { replace: true });
  }, [customer, back, next, navigate]);
  useEffect(() => { setError(''); }, [mode]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (isRegister && form.password !== form.confirm) { setError('Passwords do not match.'); return; }
    setBusy(true);
    try {
      const session = isRegister
        ? await api.customerRegister({ fullName: form.fullName, email: form.email, password: form.password })
        : await api.customerLogin({ email: form.email, password: form.password });
      setSession(session);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function google(credential) {
    setError('');
    setBusy(true);
    try {
      setSession(await api.customerGoogle(credential));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Navbar />
      <main className="auth">
        <div className="auth__card">
          <div className="auth__head">
            <h1>{isRegister ? 'Create your account' : 'Welcome back'}</h1>
            <p className="muted">
              {isRegister ? 'Save your details and come back to your loan comparisons any time.' : 'Sign in to your WabyLoan account.'}
            </p>
          </div>

          {googleClientId && (
            <>
              <GoogleButton clientId={googleClientId} onCredential={google} text={isRegister ? 'signup_with' : 'continue_with'} />
              <div className="auth__divider"><span>or</span></div>
            </>
          )}

          <form onSubmit={submit} className="auth__form" noValidate={false}>
            {isRegister && (
              <label className="field" htmlFor="a-name">
                <span className="field__label">Full name</span>
                <div className="input"><input id="a-name" autoComplete="name" value={form.fullName} onChange={set('fullName')} required minLength={2} maxLength={100} /></div>
              </label>
            )}
            <label className="field" htmlFor="a-email">
              <span className="field__label">Email</span>
              <div className="input"><input id="a-email" type="email" autoComplete="email" value={form.email} onChange={set('email')} required /></div>
            </label>
            <label className="field" htmlFor="a-password">
              <span className="field__label">Password</span>
              <div className="input">
                <input id="a-password" type="password" autoComplete={isRegister ? 'new-password' : 'current-password'}
                  value={form.password} onChange={set('password')} required minLength={isRegister ? 8 : undefined} />
              </div>
              {isRegister && <span className="field__hint">At least 8 characters.</span>}
            </label>
            {isRegister && (
              <label className="field" htmlFor="a-confirm">
                <span className="field__label">Confirm password</span>
                <div className="input"><input id="a-confirm" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} required /></div>
              </label>
            )}

            {error && <p className="error-text" role="alert">{error}</p>}

            <button className="btn btn--primary btn--block" disabled={busy}>
              {busy ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'}
            </button>
          </form>

          <p className="auth__switch">
            {isRegister
              ? <>Already have an account? <Link to={{ pathname: '/signin', search: location.search }} state={location.state}>Sign in</Link></>
              : <>New to WabyLoan? <Link to={{ pathname: '/register', search: location.search }} state={location.state}>Create an account</Link></>}
          </p>
        </div>
      </main>
      <Footer />
    </>
  );
}
