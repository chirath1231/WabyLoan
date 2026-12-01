/**
 * src/middleware/chatQuota.js
 *
 * Protects POST /api/chat and keeps the assistant from using up the Gemini allowance the payslip OCR depends on. The OCR
 * and the chat share ONE GEMINI_API_KEY, so the chat has its own, much tighter, in-memory budget:
 *
 *   burst        CHAT_RATE_LIMIT per CHAT_RATE_WINDOW_SECONDS, per IP   default 8 / 60 s   (every request, answered from the pack or not)
 *   daily / IP   CHAT_DAILY_PER_IP        default 60   } these three count only turns that actually call the model;
 *   daily / session CHAT_SESSION_DAILY    default 25   } an answer served from the knowledge pack is free
 *   global/day   CHAT_DAILY_CAP           default 300  } (admins can override it live: SystemSettings.ChatDailyCap)
 *   suggestions  CHAT_SUGGEST_RATE_LIMIT per window, per IP  default 30 / 60 s   (GET /api/chat/suggestions: no model, just chips)
 *   in flight    CHAT_MAX_INFLIGHT        default 10   model calls running at once; more get a quick 503
 *
 * The daily per-IP limit is generous on purpose: Sri Lankan mobile carriers put many subscribers behind one address (CGNAT).
 * The per-session limit (the applicant's unlock token, else a signed anonymous chat session) is the one that actually stops
 * one person; the global cap is the one that protects OCR.
 *
 * A refused request is not counted. Day = the server's local calendar day. State is in this process only (one Node instance;
 * use a shared store such as Redis if you run several). The client IP is req.ip, so behind a proxy set TRUST_PROXY (see app.js).
 */
const { ApiError } = require('./errorHandler');

const posInt = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

function createChatQuota(opts = {}) {
  const now = opts.now || (() => new Date());
  const cfg = () => ({
    burst: opts.burst || posInt(process.env.CHAT_RATE_LIMIT, 8),
    windowMs: (opts.windowSeconds || posInt(process.env.CHAT_RATE_WINDOW_SECONDS, 60)) * 1000,
    dailyPerIp: opts.dailyPerIp || posInt(process.env.CHAT_DAILY_PER_IP, 60),
    sessionDaily: opts.sessionDaily || posInt(process.env.CHAT_SESSION_DAILY, 25),
    dailyCap: opts.dailyCap || posInt(process.env.CHAT_DAILY_CAP, 300),
    suggest: opts.suggest || posInt(process.env.CHAT_SUGGEST_RATE_LIMIT, 30),
    maxInflight: opts.maxInflight || posInt(process.env.CHAT_MAX_INFLIGHT, 10),
  });
  const maxKeys = opts.maxKeys || 50000;

  let day = dayKey(now());
  let globalCount = 0;
  let inflight = 0;
  const dailyIp = new Map();
  const dailySession = new Map();
  const recent = new Map();   // ip -> timestamps inside the window
  const recentSuggest = new Map();

  const secondsToMidnight = (d) => Math.max(1, Math.ceil((new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) - d) / 1000));
  function rollDay(d) { if (dayKey(d) !== day) { day = dayKey(d); globalCount = 0; dailyIp.clear(); dailySession.clear(); } }
  function bound(map) { while (map.size > maxKeys) map.delete(map.keys().next().value); }

  function windowCheck(map, ip, limit) {
    const c = cfg();
    const d = now(), t = d.getTime();
    rollDay(d);
    ip = ip || 'unknown';
    const hits = (map.get(ip) || []).filter((x) => t - x < c.windowMs);
    if (hits.length >= limit) return { ok: false, reason: 'burst', retryAfterSec: Math.max(1, Math.ceil((hits[0] + c.windowMs - t) / 1000)) };
    hits.push(t);
    map.set(ip, hits);
    bound(map);
    return { ok: true };
  }
  /** Cheap per-IP rate check, counted for every chat request. */
  const checkBurst = (ip) => windowCheck(recent, ip, cfg().burst);
  const checkSuggest = (ip) => windowCheck(recentSuggest, ip, cfg().suggest);

  /**
   * Reserves one MODEL turn for { ip, session }. `globalCap` (optional) is the live admin setting and wins over the env default.
   * Refusal order: global, then session, then ip, so the message that is returned names the tightest limit first.
   */
  function reserve({ ip, session, globalCap } = {}) {
    const c = cfg();
    const d = now();
    rollDay(d);
    ip = ip || 'unknown';
    const cap = Number.isInteger(globalCap) && globalCap > 0 ? globalCap : c.dailyCap;
    const wait = secondsToMidnight(d);
    if (globalCount >= cap) return { ok: false, reason: 'global', retryAfterSec: wait };
    if (session && (dailySession.get(session) || 0) >= c.sessionDaily) return { ok: false, reason: 'session', retryAfterSec: wait };
    if ((dailyIp.get(ip) || 0) >= c.dailyPerIp) return { ok: false, reason: 'daily', retryAfterSec: wait };
    globalCount++;
    dailyIp.set(ip, (dailyIp.get(ip) || 0) + 1);
    if (session) dailySession.set(session, (dailySession.get(session) || 0) + 1);
    bound(dailyIp); bound(dailySession);
    return { ok: true };
  }

  /** Model-call slot. Returns a release function, or null when the process is already running the maximum. */
  function acquire() {
    if (inflight >= cfg().maxInflight) return null;
    inflight++;
    let released = false;
    return () => { if (!released) { released = true; inflight--; } };
  }

  const limiter = (check) => (req, res, next) => {
    const r = check(req.ip);
    if (r.ok) return next();
    res.set('Retry-After', String(r.retryAfterSec));
    next(new ApiError(429, 'Too many assistant messages in a short time. Please wait a moment.', { reason: 'burst', retryAfterSec: r.retryAfterSec }));
  };
  const burstMiddleware = limiter(checkBurst);
  const suggestMiddleware = limiter(checkSuggest);

  return { checkBurst, checkSuggest, reserve, acquire, burstMiddleware, suggestMiddleware, _state: () => ({ day, globalCount, inflight, ips: dailyIp.size, sessions: dailySession.size }) };
}

// On Vercel (several instances) the daily caps must be shared: use the PostgreSQL-backed version (services/sharedQuota.js).
const shared = require('../services/sharedQuota');
module.exports = { createChatQuota, quota: shared.useShared() ? shared.createSharedChatQuota() : createChatQuota() };
