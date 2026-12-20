import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { defaultApplication } from '../lib/loan';

const ApplicationContext = createContext(null);
const STORAGE_KEY = 'wabyloan.application.v1';
const TOKEN_KEY = 'wabyloan.unlock.v1';
const AMOUNT_FIELDS = ['loanCategory', 'loanAmount', 'propertyValue', 'housingDownPaymentPct', 'vehicleValuation', 'vehicleDownPaymentPct'];

function readSession(key) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function writeSession(key, value) {
  try {
    if (value == null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode / storage blocked: the app still works, answers just don't survive a reload */
  }
}

/** Holds the applicant's answers (kept for the browser tab), the lookup lists and the unlock token. */
export function ApplicationProvider({ children }) {
  const [app, setApp] = useState(() => ({ ...defaultApplication(), ...(readSession(STORAGE_KEY) || {}) }));
  const [unlock, setUnlockState] = useState(() => readSession(TOKEN_KEY)); // { token, fullName }
  const [master, setMaster] = useState({ sectors: [], occupations: [], loanCategories: [], loading: true, error: null });

  useEffect(() => { writeSession(STORAGE_KEY, app); }, [app]);

  useEffect(() => {
    let alive = true;
    api.masterData()
      .then((d) => alive && setMaster({ ...d, loading: false, error: null }))
      .catch((e) => alive && setMaster((m) => ({ ...m, loading: false, error: e.message })));
    return () => { alive = false; };
  }, []);

  const update = useCallback((patch) => setApp((a) => {
    const p = typeof patch === 'function' ? patch(a) : patch;
    // A new amount on the loan-details step replaces whatever the results page's Target Loan Amount slider was set to.
    const resetsTarget = AMOUNT_FIELDS.some((k) => k in p && p[k] !== a[k]);
    return { ...a, ...p, ...(resetsTarget && !('targetAmount' in p) ? { targetAmount: null } : {}) };
  }), []);
  const setUnlock = useCallback((u) => { setUnlockState(u); writeSession(TOKEN_KEY, u); }, []);
  const reset = useCallback(() => setApp(defaultApplication()), []);

  const value = useMemo(() => ({ app, update, reset, master, unlock, setUnlock }), [app, update, reset, master, unlock, setUnlock]);
  return <ApplicationContext.Provider value={value}>{children}</ApplicationContext.Provider>;
}

export function useApplication() {
  const ctx = useContext(ApplicationContext);
  if (!ctx) throw new Error('useApplication must be used inside <ApplicationProvider>');
  return ctx;
}
