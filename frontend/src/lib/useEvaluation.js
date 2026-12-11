import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { buildEvaluateBody, shapeOffers } from './loan';

// One evaluation per (answers, unlock token) for the life of the tab, so going results -> breakdown -> back
// doesn't re-run the whole engine.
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
        const { offers, locked, tooSmall } = shapeOffers(r.eligible, app);
        const shaped = { loading: false, raw: r, offers, locked, ineligible: [...(r.ineligible || []), ...tooSmall], gate: r.gate || null, anonymousMode: !!r.anonymousMode };
        cache.set(key, shaped);
        if (alive) setState(shaped);
      })
      .catch((e) => alive && setState({ loading: false, error: e.message }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, nonce]);

  const retry = useCallback(() => { cache.delete(key); setNonce((n) => n + 1); }, [key]);
  return { ...state, retry };
}
