/**
 * src/middleware/loginGuard.js
 *
 * Brute-force protection for POST /auth/login. Two layers:
 *
 *  1. ipLimiter  -- express-rate-limit, per client IP, counting only FAILED sign-ins (a successful one is free).
 *  2. the guard  -- consecutive-failure lockout with two counters:
 *        account + IP   (default 5 failures / 15 min)  -> locks that account for that address only, so a stranger typing
 *                                                         wrong passwords cannot lock the real admin out from their own PC;
 *        account only   (default 20 failures / 15 min) -> locks the account everywhere, which is what stops a guesser
 *                                                         who rotates addresses.
 *     Failures are recorded for usernames that do not exist too, so the lock behaves identically whether or not the
 *     account is real (no username enumeration through "locked" vs "wrong password").
 *
 * State is in memory (one Node process). It resets on restart and is not shared between instances: with several
 * instances behind a load balancer, move the counters to a shared store (Redis) -- the interface here is small on purpose.
 *
 * Env (all optional, positive integers): LOGIN_MAX_FAILS, LOGIN_MAX_FAILS_ACCOUNT, LOGIN_LOCK_MINUTES, LOGIN_IP_LIMIT.
 */
const rateLimit = require('express-rate-limit');

const posInt = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };

function createLoginGuard(opts = {}) {
  const now = opts.now || (() => Date.now());
  const perIpAccount = opts.maxFailsPerIpAccount || posInt(process.env.LOGIN_MAX_FAILS, 5);
  const perAccount = opts.maxFailsPerAccount || posInt(process.env.LOGIN_MAX_FAILS_ACCOUNT, 20);
  const windowMs = opts.windowMs || posInt(process.env.LOGIN_LOCK_MINUTES, 15) * 60 * 1000;
  const maxEntries = opts.maxEntries || 10000;
  const entries = new Map();   // key -> { hits: [timestamps], lockedUntil }

  const name = (u) => String(u || '').trim().toLowerCase().slice(0, 100);
  const keys = (username, ip) => [
    { key: `ui:${name(username)}|${ip || ''}`, max: perIpAccount },
    { key: `u:${name(username)}`, max: perAccount },
  ];

  function prune(t) {
    if (entries.size < Math.min(2000, maxEntries)) return;
    for (const [k, e] of entries) {
      e.hits = e.hits.filter((x) => t - x < windowMs);
      if (!e.hits.length && (!e.lockedUntil || e.lockedUntil <= t)) entries.delete(k);
    }
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value);   // oldest first
  }

  /** { locked: false } or { locked: true, retryAfterSec } */
  function check(username, ip) {
    const t = now();
    let until = 0;
    for (const { key } of keys(username, ip)) {
      const e = entries.get(key);
      if (e && e.lockedUntil && e.lockedUntil > t) until = Math.max(until, e.lockedUntil);
    }
    return until ? { locked: true, retryAfterSec: Math.max(1, Math.ceil((until - t) / 1000)) } : { locked: false };
  }

  function fail(username, ip) {
    const t = now();
    prune(t);
    for (const { key, max } of keys(username, ip)) {
      const e = entries.get(key) || { hits: [], lockedUntil: 0 };
      e.hits = e.hits.filter((x) => t - x < windowMs);
      e.hits.push(t);
      if (e.hits.length >= max) { e.lockedUntil = t + windowMs; e.hits = []; }
      entries.set(key, e);
    }
  }

  function success(username, ip) {
    for (const { key } of keys(username, ip)) entries.delete(key);
  }

  return { check, fail, success, _size: () => entries.size };
}

// Per-IP backstop over many usernames (credential stuffing from one address). Only failures count.
const ipLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: posInt(process.env.LOGIN_IP_LIMIT, 30),
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts from this address. Please wait a few minutes and try again.' },
});

// On Vercel (several instances) the daily caps must be shared: use the PostgreSQL-backed version (services/sharedQuota.js).
const shared = require('../services/sharedQuota');
module.exports = { createLoginGuard, ipLimiter, guard: shared.useShared() ? shared.createSharedLoginGuard() : createLoginGuard() };
