/**
 * src/middleware/ocrQuota.js
 *
 * Protects POST /ocr/extract-payslip (every call is a paid Gemini request, and the endpoint is anonymous: applicants
 * reach Step 3 before they unlock anything). Three independent ceilings, checked BEFORE the upload is parsed so a refused
 * caller costs almost nothing:
 *
 *   burst   per IP, sliding window      OCR_RATE_LIMIT        (default 6)  per OCR_RATE_WINDOW_MINUTES (default 10)
 *   daily   per IP, calendar day        OCR_DAILY_PER_IP      (default 20)
 *   global  whole server, calendar day  OCR_DAILY_CAP         (default 500)  <- the real guard on Gemini spend/quota
 *
 * A request that is refused is NOT counted. A request that is let through is counted even if Gemini then fails (it may
 * still have been billed). Day = the server's local calendar day. Counters are in memory (one Node process, reset on
 * restart; use a shared store if you run several instances). The client IP is req.ip, so behind a proxy/tunnel set
 * TRUST_PROXY (see app.js) or every visitor shares one bucket.
 *
 * 429 body: { error, retryAfterSec }, plus a Retry-After header.
 */
const { ApiError } = require('./errorHandler');

const posInt = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

function createOcrQuota(opts = {}) {
  const now = opts.now || (() => new Date());
  const burst = opts.burst || posInt(process.env.OCR_RATE_LIMIT, 6);
  const windowMs = opts.windowMs || posInt(process.env.OCR_RATE_WINDOW_MINUTES, 10) * 60 * 1000;
  const dailyPerIp = opts.dailyPerIp || posInt(process.env.OCR_DAILY_PER_IP, 20);
  const dailyCap = opts.dailyCap || posInt(process.env.OCR_DAILY_CAP, 500);
  const maxIps = opts.maxIps || 50000;

  let day = dayKey(now());
  let globalCount = 0;
  const daily = new Map();   // ip -> count today
  const recent = new Map();  // ip -> [timestamps within the window]

  const secondsToMidnight = (d) => Math.max(1, Math.ceil((new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) - d) / 1000));

  function admit(ip) {
    const d = now(), t = d.getTime();
    if (dayKey(d) !== day) { day = dayKey(d); globalCount = 0; daily.clear(); }
    ip = ip || 'unknown';

    if (globalCount >= dailyCap) return { ok: false, retryAfterSec: secondsToMidnight(d), reason: 'global' };
    if ((daily.get(ip) || 0) >= dailyPerIp) return { ok: false, retryAfterSec: secondsToMidnight(d), reason: 'daily' };
    const hits = (recent.get(ip) || []).filter((x) => t - x < windowMs);
    if (hits.length >= burst) return { ok: false, retryAfterSec: Math.max(1, Math.ceil((hits[0] + windowMs - t) / 1000)), reason: 'burst' };

    hits.push(t);
    recent.set(ip, hits);
    daily.set(ip, (daily.get(ip) || 0) + 1);
    globalCount++;
    if (recent.size > maxIps) recent.delete(recent.keys().next().value);
    if (daily.size > maxIps) daily.delete(daily.keys().next().value);
    return { ok: true };
  }

  function middleware(req, res, next) {
    const r = admit(req.ip);
    if (r.ok) return next();
    res.set('Retry-After', String(r.retryAfterSec));
    const msg = r.reason === 'global'
      ? 'Payslip scanning has reached its daily limit. Please enter your salary details manually, or try again tomorrow.'
      : r.reason === 'daily'
        ? 'You have reached the daily limit for payslip scans. Please enter your salary details manually, or try again tomorrow.'
        : 'Too many payslip scans in a short time. Please wait a few minutes, or enter your salary details manually.';
    const err = new ApiError(429, msg, { retryAfterSec: r.retryAfterSec });
    next(err);
  }

  return { middleware, admit, _state: () => ({ day, globalCount, ips: daily.size }) };
}

// On Vercel (several instances) the daily caps must be shared: use the PostgreSQL-backed version (services/sharedQuota.js).
const shared = require('../services/sharedQuota');
module.exports = { createOcrQuota, quota: shared.useShared() ? shared.createSharedOcrQuota() : createOcrQuota() };
