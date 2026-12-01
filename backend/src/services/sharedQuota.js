/**
 * src/services/sharedQuota.js  —  PostgreSQL-backed counters for the chat quota, the OCR quota and the login lockout.
 *
 * WHY: chatQuota.js, ocrQuota.js and loginGuard.js keep their counters in process memory. That is correct for one Node
 * server, but on Vercel every warm function instance is a separate process with its own memory, so a "daily cap of 300
 * model calls" would really be 300 PER INSTANCE, and a locked-out login could simply retry until it reached another
 * instance. Here the counters that must hold across the whole site live in one table ("RateLimitCounters"), which every
 * instance shares:
 *
 *   chat   global daily cap, daily per session, daily per IP          (model turns only, exactly as chatQuota.reserve)
 *   OCR    global daily cap, daily per IP                             (exactly as ocrQuota.admit)
 *   login  failures per account+IP and per account, and the lockout   (exactly as loginGuard.check / fail / success)
 *
 * What stays per instance, on purpose: the short burst windows (8 chat / 60 s, 6 OCR / 10 min per IP) and the number of
 * model calls running at once. Both protect the instance itself, cost one extra database round trip if shared, and their
 * limits are seconds-to-minutes long, so being per instance does not change what an applicant experiences.
 *
 * Same environment variables and defaults as the in-memory versions. "Day" is the Sri Lanka calendar day (Asia/Colombo,
 * UTC+05:30), which is what the in-memory versions used on a server in Colombo; Vercel's own clock is UTC.
 *
 * Each check is ONE atomic statement (INSERT ... ON CONFLICT DO UPDATE ... WHERE count < limit), so two instances can
 * never both take the last slot. A reservation that spans several counters runs in one transaction: all or nothing.
 * If the database cannot be reached the request is REFUSED (fail closed): an unavailable assistant is harmless, an
 * uncapped paid API is not.
 */
const { query, withTransaction } = require('../config/db');
const { ApiError } = require('../middleware/errorHandler');

const posInt = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };
const COLOMBO_OFFSET_MS = 5.5 * 3600 * 1000;   // Sri Lanka has no daylight saving

/** 'YYYY-MM-DD' of the Sri Lanka calendar day, and whole seconds until its midnight. */
function colomboDay(now = new Date()) {
  const local = new Date(now.getTime() + COLOMBO_OFFSET_MS);
  const day = local.toISOString().slice(0, 10);
  const nextMidnightUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) - COLOMBO_OFFSET_MS;
  return { day, secondsToMidnight: Math.max(1, Math.ceil((nextMidnightUtc - now.getTime()) / 1000)) };
}

/* ------------------------------------------------------------------------------------------------ counter primitives */

/** Adds 1 to `key` unless it already reached `limit`. A key past its expiry starts again from 1 with a new expiry of
 * `ttlSec`. Returns { ok, count, retryAfterSec }. `db` is the pool helper or a transaction client. */
async function take(db, key, limit, ttlSec) {
  const r = await db.query(
    `INSERT INTO "RateLimitCounters" AS c ("Key", "Count", "ExpiresAt")
     VALUES ($1, 1, now() + make_interval(secs => $3))
     ON CONFLICT ("Key") DO UPDATE SET
       "Count"     = CASE WHEN c."ExpiresAt" <= now() THEN 1 ELSE c."Count" + 1 END,
       "ExpiresAt" = CASE WHEN c."ExpiresAt" <= now() THEN EXCLUDED."ExpiresAt" ELSE c."ExpiresAt" END
     WHERE c."ExpiresAt" <= now() OR c."Count" < $2
     RETURNING "Count"`,
    [key, limit, ttlSec]
  );
  if (r.rows.length) return { ok: true, count: r.rows[0].Count };
  const cur = await db.query(
    `SELECT GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("ExpiresAt" - now()))))::int AS "Wait" FROM "RateLimitCounters" WHERE "Key" = $1`,
    [key]
  );
  return { ok: false, retryAfterSec: cur.rows.length ? cur.rows[0].Wait : ttlSec };
}

/** Current (unexpired) count of `key`, 0 when absent. */
async function peek(key) {
  const r = await query(`SELECT "Count" FROM "RateLimitCounters" WHERE "Key" = $1 AND "ExpiresAt" > now()`, [key]);
  return r.rows.length ? r.rows[0].Count : 0;
}

/** Seconds left on `key` (e.g. a lock), 0 when absent or expired. */
async function ttlOf(keys) {
  const r = await query(
    `SELECT COALESCE(MAX(CEIL(EXTRACT(EPOCH FROM ("ExpiresAt" - now())))), 0)::int AS "Wait"
     FROM "RateLimitCounters" WHERE "Key" = ANY($1::text[]) AND "ExpiresAt" > now()`,
    [keys]
  );
  return r.rows[0].Wait;
}

/** Expired rows are deleted now and then (about 1 call in 50), so the table stays tiny without a scheduled job. */
function maybeSweep() {
  if (Math.random() >= 0.02) return;
  query(`DELETE FROM "RateLimitCounters" WHERE "ExpiresAt" < now() - interval '1 hour'`)
    .catch((err) => console.warn('[quota] sweep of expired counters failed (harmless):', err.message));
}

/** One in-memory sliding window per instance (the burst limits). */
function memoryWindow(maxKeys = 50000) {
  const hits = new Map();
  return (key, limit, windowMs, t = Date.now()) => {
    const list = (hits.get(key) || []).filter((x) => t - x < windowMs);
    if (list.length >= limit) return { ok: false, retryAfterSec: Math.max(1, Math.ceil((list[0] + windowMs - t) / 1000)) };
    list.push(t);
    hits.set(key, list);
    while (hits.size > maxKeys) hits.delete(hits.keys().next().value);
    return { ok: true };
  };
}

/* ------------------------------------------------------------------------------------------------ chat */

/** Same interface as chatQuota.createChatQuota(); reserve() and _state() return promises (callers await them). */
function createSharedChatQuota() {
  const cfg = () => ({
    burst: posInt(process.env.CHAT_RATE_LIMIT, 8),
    windowMs: posInt(process.env.CHAT_RATE_WINDOW_SECONDS, 60) * 1000,
    dailyPerIp: posInt(process.env.CHAT_DAILY_PER_IP, 60),
    sessionDaily: posInt(process.env.CHAT_SESSION_DAILY, 25),
    dailyCap: posInt(process.env.CHAT_DAILY_CAP, 300),
    suggest: posInt(process.env.CHAT_SUGGEST_RATE_LIMIT, 30),
    maxInflight: posInt(process.env.CHAT_MAX_INFLIGHT, 10),
  });
  const burstWindow = memoryWindow();
  const suggestWindow = memoryWindow();
  let inflight = 0;

  const checkBurst = (ip) => burstWindow(ip || 'unknown', cfg().burst, cfg().windowMs);
  const checkSuggest = (ip) => suggestWindow(ip || 'unknown', cfg().suggest, cfg().windowMs);

  /** Reserves one MODEL turn: global, then session, then IP — the first limit hit is the reason returned. */
  async function reserve({ ip, session, globalCap } = {}) {
    const c = cfg();
    const { day, secondsToMidnight } = colomboDay();
    const cap = Number.isInteger(globalCap) && globalCap > 0 ? globalCap : c.dailyCap;
    const ttl = secondsToMidnight + 3600;   // the key carries the date, so a little slack past midnight is harmless
    const steps = [
      { reason: 'global', key: `chat:global:${day}`, limit: cap },
      ...(session ? [{ reason: 'session', key: `chat:session:${day}:${session}`, limit: c.sessionDaily }] : []),
      { reason: 'daily', key: `chat:ip:${day}:${ip || 'unknown'}`, limit: c.dailyPerIp },
    ];
    maybeSweep();
    try {
      return await withTransaction(async (tx) => {
        for (const s of steps) {
          const r = await take(tx, s.key, s.limit, ttl);
          if (!r.ok) {
            const e = new Error('limit'); e.quota = { ok: false, reason: s.reason, retryAfterSec: secondsToMidnight }; throw e;
          }
        }
        return { ok: true };
      });
    } catch (err) {
      if (err.quota) return err.quota;   // rolled back: nothing was counted
      console.error('[chat-quota] counter store unavailable -- refusing the model turn:', err.message);
      return { ok: false, reason: 'global', retryAfterSec: 60 };
    }
  }

  /** Model-call slot for THIS instance. Returns a release function, or null when it is already running the maximum. */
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

  async function _state() {
    const { day } = colomboDay();
    const r = await query(
      `SELECT
         COALESCE(SUM("Count") FILTER (WHERE "Key" = $1), 0)::int AS "GlobalCount",
         COUNT(*) FILTER (WHERE "Key" LIKE $2)::int AS "Ips",
         COUNT(*) FILTER (WHERE "Key" LIKE $3)::int AS "Sessions"
       FROM "RateLimitCounters" WHERE "ExpiresAt" > now()`,
      [`chat:global:${day}`, `chat:ip:${day}:%`, `chat:session:${day}:%`]
    );
    const s = r.rows[0];
    return { day, globalCount: s.GlobalCount, inflight, ips: s.Ips, sessions: s.Sessions, store: 'postgres (shared by all instances)' };
  }

  return { checkBurst, checkSuggest, reserve, acquire, burstMiddleware: limiter(checkBurst), suggestMiddleware: limiter(checkSuggest), _state };
}

/* ------------------------------------------------------------------------------------------------ OCR */

/** Same interface as ocrQuota.createOcrQuota(); admit() is async and middleware awaits it. */
function createSharedOcrQuota() {
  const cfg = () => ({
    burst: posInt(process.env.OCR_RATE_LIMIT, 6),
    windowMs: posInt(process.env.OCR_RATE_WINDOW_MINUTES, 10) * 60 * 1000,
    dailyPerIp: posInt(process.env.OCR_DAILY_PER_IP, 20),
    dailyCap: posInt(process.env.OCR_DAILY_CAP, 500),
  });
  const burstWindow = memoryWindow();

  async function admit(ip) {
    const c = cfg();
    ip = ip || 'unknown';
    const { day, secondsToMidnight } = colomboDay();
    const ttl = secondsToMidnight + 3600;
    maybeSweep();
    try {
      return await withTransaction(async (tx) => {
        const g = await take(tx, `ocr:global:${day}`, c.dailyCap, ttl);
        if (!g.ok) { const e = new Error('limit'); e.quota = { ok: false, retryAfterSec: secondsToMidnight, reason: 'global' }; throw e; }
        const d = await take(tx, `ocr:ip:${day}:${ip}`, c.dailyPerIp, ttl);
        if (!d.ok) { const e = new Error('limit'); e.quota = { ok: false, retryAfterSec: secondsToMidnight, reason: 'daily' }; throw e; }
        const b = burstWindow(ip, c.burst, c.windowMs);   // checked last and inside the transaction: a burst refusal rolls the daily counts back
        if (!b.ok) { const e = new Error('limit'); e.quota = { ok: false, retryAfterSec: b.retryAfterSec, reason: 'burst' }; throw e; }
        return { ok: true };
      });
    } catch (err) {
      if (err.quota) return err.quota;
      console.error('[ocr-quota] counter store unavailable -- refusing the scan:', err.message);
      return { ok: false, retryAfterSec: 60, reason: 'global' };
    }
  }

  async function middleware(req, res, next) {
    const r = await admit(req.ip);
    if (r.ok) return next();
    res.set('Retry-After', String(r.retryAfterSec));
    const msg = r.reason === 'global'
      ? 'Payslip scanning has reached its daily limit. Please enter your salary details manually, or try again tomorrow.'
      : r.reason === 'daily'
        ? 'You have reached the daily limit for payslip scans. Please enter your salary details manually, or try again tomorrow.'
        : 'Too many payslip scans in a short time. Please wait a few minutes, or enter your salary details manually.';
    next(new ApiError(429, msg, { retryAfterSec: r.retryAfterSec }));
  }

  async function _state() {
    const { day } = colomboDay();
    return { day, globalCount: await peek(`ocr:global:${day}`), store: 'postgres (shared by all instances)' };
  }

  return { middleware, admit, _state };
}

/* ------------------------------------------------------------------------------------------------ login */

/** Same interface as loginGuard.createLoginGuard(); check / fail / success are async (authController awaits them).
 * Failures are counted in a fixed window of LOGIN_LOCK_MINUTES (the in-memory version slides it); reaching the limit
 * locks for LOGIN_LOCK_MINUTES and resets the count, exactly as before. */
function createSharedLoginGuard() {
  const cfg = () => ({
    perIpAccount: posInt(process.env.LOGIN_MAX_FAILS, 5),
    perAccount: posInt(process.env.LOGIN_MAX_FAILS_ACCOUNT, 20),
    windowSec: posInt(process.env.LOGIN_LOCK_MINUTES, 15) * 60,
  });
  const name = (u) => String(u || '').trim().toLowerCase().slice(0, 100);
  const keys = (username, ip) => {
    const c = cfg();
    return [
      { key: `login:ui:${name(username)}|${ip || ''}`, max: c.perIpAccount },
      { key: `login:u:${name(username)}`, max: c.perAccount },
    ];
  };

  async function check(username, ip) {
    const wait = await ttlOf(keys(username, ip).map((k) => `${k.key}:lock`));
    return wait > 0 ? { locked: true, retryAfterSec: wait } : { locked: false };
  }

  async function fail(username, ip) {
    const { windowSec } = cfg();
    maybeSweep();
    for (const { key, max } of keys(username, ip)) {
      const r = await take({ query }, key, 2147483647, windowSec);   // never refuses: just counts
      if (r.ok && r.count >= max) {
        await query(
          `INSERT INTO "RateLimitCounters" ("Key", "Count", "ExpiresAt") VALUES ($1, 1, now() + make_interval(secs => $2))
           ON CONFLICT ("Key") DO UPDATE SET "Count" = 1, "ExpiresAt" = EXCLUDED."ExpiresAt"`,
          [`${key}:lock`, windowSec]
        );
        await query(`DELETE FROM "RateLimitCounters" WHERE "Key" = $1`, [key]);
      }
    }
  }

  async function success(username, ip) {
    const ks = keys(username, ip).flatMap((k) => [k.key, `${k.key}:lock`]);
    await query(`DELETE FROM "RateLimitCounters" WHERE "Key" = ANY($1::text[])`, [ks]);
  }

  return { check, fail, success };
}

/** The shared store is used whenever the API runs against a database (always, in practice). Set QUOTA_STORE=memory to
 * fall back to the original per-process counters (e.g. for unit tests without a database). */
const useShared = () => process.env.QUOTA_STORE !== 'memory' && !!process.env.DATABASE_URL;

module.exports = { createSharedChatQuota, createSharedOcrQuota, createSharedLoginGuard, colomboDay, useShared };
