/**
 * src/middleware/corsConfig.js
 *
 * CORS_ORIGIN accepts: a single origin, a comma-separated list of origins, or * (everything).
 *
 *   NODE_ENV=production, CORS_ORIGIN unset  -> NO cross-origin access (no CORS headers at all). Correct when the page is
 *                                              served by this same server (SERVE_FRONTEND=true) or by a reverse proxy on
 *                                              the same origin. This is the change: it used to fall back to "*".
 *   NODE_ENV=production, CORS_ORIGIN=*      -> allowed, because it was asked for explicitly, with a startup warning.
 *   otherwise (development / test)          -> unset means "*" so local testing from file:// or another port keeps working.
 *   a list                                  -> only those origins (trailing slashes ignored); anything else gets no headers.
 *
 * Requests with no Origin header (same-origin pages, curl, server-to-server) are never blocked by this: CORS is a browser rule.
 */
function parseOrigins(raw) {
  return String(raw || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
}

function describeCors(env = process.env) {
  const raw = String(env.CORS_ORIGIN || '').trim();
  const prod = env.NODE_ENV === 'production';
  if (!raw) return { mode: prod ? 'none' : 'any-dev', origins: [] };
  if (raw === '*') return { mode: prod ? 'any-explicit-prod' : 'any', origins: [] };
  return { mode: 'list', origins: parseOrigins(raw) };
}

function buildCorsOptions(env = process.env) {
  const d = describeCors(env);
  const common = { exposedHeaders: ['Retry-After'] };   // lets the page read how long a 429 asks it to wait
  if (d.mode === 'none') return { ...common, origin: false };
  if (d.mode === 'list') {
    return {
      ...common,
      origin(origin, cb) {
        if (!origin) return cb(null, true);
        cb(null, d.origins.includes(String(origin).replace(/\/+$/, '')) ? origin : false);
      },
    };
  }
  return { ...common, origin: '*' };
}

/** One startup line so the effective policy is never a surprise. */
function logCorsPolicy(env = process.env, log = console) {
  const d = describeCors(env);
  if (d.mode === 'none') log.warn('[cors] production with CORS_ORIGIN unset: cross-origin browser access is OFF (same-origin only). Set CORS_ORIGIN to allow a separate front-end origin.');
  else if (d.mode === 'any-explicit-prod') log.warn('[cors] CORS_ORIGIN=* in production: ANY website may call this API from a browser. Prefer an explicit origin list.');
  else if (d.mode === 'list') log.log(`[cors] allowed origins: ${d.origins.join(', ')}`);
}

module.exports = { buildCorsOptions, describeCors, logCorsPolicy };
