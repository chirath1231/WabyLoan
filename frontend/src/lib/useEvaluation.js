import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { buildEvaluateBody, requestedAmount, shapeOffers } from './loan';

// One API evaluation per (answers, unlock token) for the life of the tab, so going results -> breakdown -> back
// doesn't re-run the whole engine. Only the raw response is cached: the target amount and the rate filter are applied
// locally (they aren't part of the request), so moving the amount slider or switching Fixed/Variable is instant.
const cache = new Map();

export function useEvaluation() {
  const { app, unlock } = useApplication();
  const body = JSON.stringify(buildEvaluateBody(app));
  const key = `${body}|${unlock?.token || ''}`;
  const [state, setState] = useState(() => cache.get(key) || { loading: true });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (cache.has(key) && nonce === 0) { setState(cache.get(key)); return undefined; }
    let alive = true;
    setState({ loading: true });
    api.evaluate(JSON.parse(body), unlock?.token)
      .then((r) => {
        const done = { loading: false, raw: r };
        cache.set(key, done);
        if (alive) setState(done);
      })
      .catch((e) => alive && setState({ loading: false, error: e.message }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, nonce]);

  const want = requestedAmount(app);
  const rateFilter = app.rateFilter || 'all';
  const shaped = useMemo(() => {
    const r = state.raw;
    if (!r) return null;
    const { offers, locked, tooSmall, noRateType } = shapeOffers(r.eligible, app, rateFilter);
    const real = (r.eligible || []).filter((o) => !o.locked);
    return {
      offers,
      locked,
      ineligible: [...(r.ineligible || []), ...tooSmall, ...noRateType],
      gate: r.gate || null,
      anonymousMode: !!r.anonymousMode,
      hasFixed: real.some((o) => o.rateOptions?.fixed),
      hasVariable: real.some((o) => o.rateOptions?.variable),
      // Top of the Target Loan Amount slider: the most the applicant could borrow anywhere on repayment capacity alone.
      maxBorrowable: Math.max(r.gate?.uncappedMaxLoanAcrossAll || 0, ...real.map((o) => o.uncappedMaxLoan ?? o.maxLoan ?? 0), 0),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.raw, want, rateFilter, app.termYears]);

  const retry = useCallback(() => { cache.delete(key); setNonce((n) => n + 1); }, [key]);
  return { loading: !!state.loading, error: state.error, raw: state.raw, ...(shaped || {}), retry };
}
