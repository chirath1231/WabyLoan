/**
 * src/services/chatTelemetry.js
 *
 * Privacy-compliant telemetry for the assistant. The ONLY fields that can ever be recorded are the ones listed in FIELDS:
 * step, lang, latencyMs, tokenCount, refusalReason and the answer source. The text a person typed, the answer, facts, ids and
 * addresses are not accepted here at all (record() ignores every other key), so a future change cannot leak them by accident.
 *
 * Output: one JSON line per turn on the console (CHAT_LOG=off silences it) and in-memory counters for today that the admin
 * endpoint GET /api/chat/stats returns. Counters reset at local midnight and on restart.
 */
const FIELDS = ['step', 'lang', 'latencyMs', 'tokenCount', 'refusalReason', 'source'];
const SOURCES = ['kb', 'llm', 'fallback', 'refused', 'limited', 'error'];
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

function createTelemetry(opts = {}) {
  const now = opts.now || (() => new Date());
  const log = opts.log || ((line) => { if (process.env.CHAT_LOG !== 'off') console.log(line); });
  let day = dayKey(now());
  let s;
  const fresh = () => ({ turns: 0, bySource: {}, byStep: {}, byLang: {}, refusals: {}, tokens: 0, latencySum: 0, latencyN: 0, latencies: [] });
  s = fresh();

  const bump = (obj, k) => { obj[k] = (obj[k] || 0) + 1; };

  function record(entry = {}) {
    const d = now();
    if (dayKey(d) !== day) { day = dayKey(d); s = fresh(); }
    const e = {};
    for (const k of FIELDS) if (entry[k] !== undefined && entry[k] !== null) e[k] = entry[k];
    // Normalise so a bug elsewhere cannot smuggle free text in through an allowed key.
    if (!Number.isInteger(e.step) || e.step < 1 || e.step > 5) delete e.step;
    if (!['en', 'si', 'ta'].includes(e.lang)) delete e.lang;
    if (!SOURCES.includes(e.source)) delete e.source;
    e.latencyMs = Number.isFinite(e.latencyMs) ? Math.max(0, Math.round(e.latencyMs)) : undefined;
    e.tokenCount = Number.isFinite(e.tokenCount) ? Math.max(0, Math.round(e.tokenCount)) : undefined;
    e.refusalReason = typeof e.refusalReason === 'string' && /^[a-z_]{1,32}$/.test(e.refusalReason) ? e.refusalReason : undefined;
    Object.keys(e).forEach((k) => e[k] === undefined && delete e[k]);

    s.turns++;
    if (e.source) bump(s.bySource, e.source);
    if (e.step) bump(s.byStep, String(e.step));
    if (e.lang) bump(s.byLang, e.lang);
    if (e.refusalReason) bump(s.refusals, e.refusalReason);
    if (e.tokenCount) s.tokens += e.tokenCount;
    if (e.latencyMs !== undefined) { s.latencySum += e.latencyMs; s.latencyN++; s.latencies.push(e.latencyMs); if (s.latencies.length > 500) s.latencies.shift(); }
    log(`[chat] ${JSON.stringify(e)}`);
    return e;
  }

  function snapshot() {
    const lat = [...s.latencies].sort((a, b) => a - b);
    const pct = (p) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] : null);
    return {
      day, turns: s.turns, bySource: { ...s.bySource }, byStep: { ...s.byStep }, byLang: { ...s.byLang }, refusals: { ...s.refusals },
      tokens: s.tokens, avgLatencyMs: s.latencyN ? Math.round(s.latencySum / s.latencyN) : null, p95LatencyMs: pct(0.95),
    };
  }

  return { record, snapshot, FIELDS };
}

module.exports = { createTelemetry, telemetry: createTelemetry(), FIELDS };
