import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '../api/client';
import { buildEvaluateBody, defaultApplication, shapeOffers } from '../lib/loan';

const Ctx = createContext(null);
const KEYS = { app: 'wabyloan.application.v1', unlock: 'wabyloan.unlock.v1', saved: 'wabyloan.saved.v1' };

const load = async (k) => { try { const v = await AsyncStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } };
const save = (k, v) => AsyncStorage.setItem(k, JSON.stringify(v)).catch(() => {});

/** Applicant answers, lookup lists, the unlock token, saved offers and the latest evaluation, kept across launches. */
export function ApplicationProvider({ children }) {
  const [ready, setReady] = useState(false);
  const [app, setApp] = useState(defaultApplication);
  const [unlock, setUnlockState] = useState(null);
  const [saved, setSaved] = useState([]);
  const [master, setMaster] = useState({ sectors: [], occupations: [], loanCategories: [], loading: true, error: null });
  const [evaluation, setEvaluation] = useState({ loading: false });
  const evalKey = useRef('');

  useEffect(() => {
    Promise.all([load(KEYS.app), load(KEYS.unlock), load(KEYS.saved)]).then(([a, u, s]) => {
      if (a) setApp({ ...defaultApplication(), ...a });
      if (u) setUnlockState(u);
      if (Array.isArray(s)) setSaved(s);
      setReady(true);
    });
  }, []);
  useEffect(() => { if (ready) save(KEYS.app, app); }, [app, ready]);

  const loadMaster = useCallback(() => {
    setMaster((m) => ({ ...m, loading: true, error: null }));
    api.masterData()
      .then((d) => setMaster({ ...d, loading: false, error: null }))
      .catch((e) => setMaster((m) => ({ ...m, loading: false, error: e.message })));
  }, []);
  useEffect(loadMaster, [loadMaster]);

  const update = useCallback((patch) => setApp((a) => ({ ...a, ...(typeof patch === 'function' ? patch(a) : patch) })), []);
  const setUnlock = useCallback((u) => { setUnlockState(u); if (u) save(KEYS.unlock, u); else AsyncStorage.removeItem(KEYS.unlock); }, []);
  const toggleSaved = useCallback((offer) => setSaved((list) => {
    const next = list.some((o) => o.key === offer.key) ? list.filter((o) => o.key !== offer.key) : [{ ...offer, savedAt: Date.now() }, ...list];
    save(KEYS.saved, next);
    return next;
  }), []);
  const reset = useCallback(() => { setApp(defaultApplication()); setEvaluation({ loading: false }); evalKey.current = ''; }, []);

  /** Runs POST /eligibility/evaluate for the current answers (skipped if nothing changed unless forced). */
  const evaluate = useCallback(async (force = false, tokenOverride) => {
    const token = tokenOverride ?? unlock?.token;
    const body = buildEvaluateBody(app);
    const key = JSON.stringify(body) + (token || '');
    if (!force && key === evalKey.current) return;
    evalKey.current = key;
    setEvaluation({ loading: true });
    try {
      const r = await api.evaluate(body, token);
      if (evalKey.current !== key) return;
      setEvaluation({ loading: false, ...shapeOffers(r.eligible, app), ineligible: r.ineligible || [], gate: r.gate || null, anonymousMode: !!r.anonymousMode });
    } catch (e) {
      if (evalKey.current === key) { evalKey.current = ''; setEvaluation({ loading: false, error: e.message }); }
    }
  }, [app, unlock?.token]);

  const value = useMemo(() => ({ ready, app, update, reset, master, reloadMaster: loadMaster, unlock, setUnlock, saved, toggleSaved, evaluation, evaluate }),
    [ready, app, update, reset, master, loadMaster, unlock, setUnlock, saved, toggleSaved, evaluation, evaluate]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApplication() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApplication must be used inside <ApplicationProvider>');
  return ctx;
}
