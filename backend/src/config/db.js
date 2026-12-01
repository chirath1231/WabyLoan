/**
 * Single shared PostgreSQL connection pool (Supabase) for the whole app.
 *
 * Replaces the old mssql ConnectionPool. Every repository goes through query() / withTransaction()
 * below -- never `new Pool()` anywhere else, or each request would open its own connections.
 *
 * Connection: DATABASE_URL is Supabase's *Transaction pooler* string (port 6543). That pooler is built
 * for serverless platforms like Vercel, where every function instance has its own tiny pool; it hands
 * a real Postgres connection out per transaction, so hundreds of short-lived instances never exhaust
 * the database's connection limit.
 *
 * Type parsing is set up so rows come back with exactly the JS types the mssql driver produced, and
 * the API's JSON responses stay identical:
 *   numeric/decimal -> number   (pg's default is a string)
 *   bigint (COUNT)  -> number   (pg's default is a string)
 *   timestamp       -> Date, read as UTC  (mssql's default useUTC behaviour)
 *   date            -> Date at UTC midnight (same as mssql)
 */
const pg = require('pg');

const { Pool, types } = pg;

// JS Date parameters are sent as UTC wall-clock time, matching mssql's useUTC behaviour.
pg.defaults.parseInputDatesAsUTC = true;

types.setTypeParser(types.builtins.NUMERIC, (v) => (v === null ? null : parseFloat(v)));
types.setTypeParser(types.builtins.INT8, (v) => (v === null ? null : parseInt(v, 10)));
types.setTypeParser(types.builtins.TIMESTAMP, (v) => (v === null ? null : new Date(v.replace(' ', 'T') + 'Z')));
types.setTypeParser(types.builtins.DATE, (v) => (v === null ? null : new Date(v + 'T00:00:00Z')));

/**
 * The app's "current time" in SQL. Your SQL Server's GETDATE() returned Sri Lanka local time, and every
 * existing timestamp in the data is in that clock -- Supabase runs in UTC, so this keeps new rows on the
 * same clock as the old ones. Constants only (never user input), safe to interpolate into SQL text.
 */
const APP_TIMEZONE = 'Asia/Colombo';
const NOW = `(now() AT TIME ZONE '${APP_TIMEZONE}')`;
const TODAY = `(now() AT TIME ZONE '${APP_TIMEZONE}')::date`;
const UTC_NOW = `(now() AT TIME ZONE 'UTC')`;

/**
 * DATABASE_URL, or one assembled from the separate DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD variables
 * (the older .env style), so either form of configuration works. Returns '' when neither is set.
 */
function connectionString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const { DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD } = process.env;
  if (!DB_HOST || !DB_NAME || !DB_USER) return '';
  const auth = `${encodeURIComponent(DB_USER)}${DB_PASSWORD ? `:${encodeURIComponent(DB_PASSWORD)}` : ''}`;
  return `postgresql://${auth}@${DB_HOST}:${DB_PORT || 5432}/${encodeURIComponent(DB_NAME)}`;
}

// Publish the assembled URL so everything else that checks DATABASE_URL (e.g. services/sharedQuota.js) sees it too.
if (!process.env.DATABASE_URL && connectionString()) process.env.DATABASE_URL = connectionString();

function sslConfig() {
  const mode = String(process.env.DB_SSL || '').trim().toLowerCase();
  if (mode === 'false' || mode === 'disable') return false;
  const url = connectionString();
  if (!mode && /@(localhost|127\.0\.0\.1)[:/]/.test(url)) return false; // a local Postgres for development
  // Supabase requires TLS. Its certificate is signed by Supabase's own CA, which Node does not ship with,
  // so the chain is not verified here (the connection is still encrypted).
  return { rejectUnauthorized: false };
}

let pool = null;

/** Returns the shared pool, creating it on first call. */
function getPool() {
  if (!pool) {
    const url = connectionString();
    if (!url) {
      throw new Error('DATABASE_URL is not set (nor DB_HOST / DB_NAME / DB_USER). Copy .env.example to .env (or set it in Vercel) with your Supabase connection string.');
    }
    pool = new Pool({
      connectionString: url,
      ssl: sslConfig(),
      // On Vercel each function instance serves one request at a time, so a couple of connections is plenty;
      // the Supabase pooler does the real pooling. Locally 10 matches the old mssql pool size.
      max: Number(process.env.DB_POOL_MAX) || (process.env.VERCEL ? 2 : 10),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    pool.on('error', (err) => {
      // An idle client died (network blip, pooler restart). pg removes it from the pool by itself;
      // log it so it does not crash the process.
      console.error('PostgreSQL pool error:', err.message);
    });
  }
  return pool;
}

/** Runs one parameterized statement: query('SELECT ... WHERE "BankId" = $1', [bankId]). Returns pg's result
 * ({ rows, rowCount }). */
function query(text, params = []) {
  return getPool().query(text, params);
}

/** Runs fn(client) inside BEGIN / COMMIT on one connection; any error rolls everything back and is re-thrown.
 * Use client.query(text, params) for every statement that must be part of the transaction. */
async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (e) { /* the original error matters more */ }
    throw err;
  } finally {
    client.release();
  }
}

/** Builds a positional parameter list for dynamically assembled SQL:
 *   const p = params();  `... WHERE "Code" = ${p.add(code)}`  ...  query(text, p.values)
 * add() pushes the value and returns its placeholder ($1, $2, ...). */
function params() {
  const values = [];
  return {
    values,
    add(value) {
      values.push(value === undefined ? null : value);
      return `$${values.length}`;
    },
  };
}

/** True for a unique / primary-key violation (SQL Server error 2627 / 2601 before). */
function isUniqueViolation(err) {
  return !!err && err.code === '23505';
}

/** Verifies the database is reachable (used by server.js at startup and by /api/health/db). */
async function ping() {
  await query('SELECT 1');
}

/** Closes the pool (tests / graceful shutdown). */
async function closePool() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

module.exports = {
  getPool, query, withTransaction, params, isUniqueViolation, ping, closePool,
  NOW, TODAY, UTC_NOW, APP_TIMEZONE,
};
