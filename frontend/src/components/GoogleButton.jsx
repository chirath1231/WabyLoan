import { useEffect, useRef, useState } from 'react';

const GSI_SRC = 'https://accounts.google.com/gsi/client';
let gsiPromise = null;

function loadGsi() {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gsiPromise) {
    gsiPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = GSI_SRC;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => { gsiPromise = null; reject(new Error('Could not load Google sign-in.')); };
      document.head.appendChild(s);
    });
  }
  return gsiPromise;
}

/** Google's own "Continue with Google" button. Calls onCredential(idToken); the server verifies it. */
export function GoogleButton({ clientId, onCredential, text = 'continue_with' }) {
  const ref = useRef(null);
  const cb = useRef(onCredential);
  cb.current = onCredential;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    loadGsi().then(() => {
      if (cancelled || !ref.current) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (res) => cb.current(res.credential),
      });
      window.google.accounts.id.renderButton(ref.current, {
        theme: 'outline', size: 'large', shape: 'pill', text,
        width: Math.min(ref.current.offsetWidth || 360, 400),
      });
    }, () => !cancelled && setFailed(true));
    return () => { cancelled = true; };
  }, [clientId, text]);

  if (!clientId) return null;
  if (failed) return <p className="error-text">Google sign-in could not be loaded. Use your email and password instead.</p>;
  return <div ref={ref} className="auth__google" />;
}
