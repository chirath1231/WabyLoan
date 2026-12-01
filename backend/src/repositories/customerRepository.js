/**
 * Customer accounts for the public website ("Sign in" / "Register"). Staff accounts live in "Users" (userRepository.js).
 */
const fs = require('fs');
const path = require('path');
const { query, getPool } = require('../config/db');

const MIGRATION = path.join(__dirname, '..', '..', 'database', 'migrations', '2026-12-01_customer_accounts.sql');

let ready = null;
/** Creates the "Customers" table on first use (the migration is idempotent), so a deploy needs no manual SQL step. */
function ensureTable() {
  if (!ready) {
    // No params: pg uses the simple protocol, which allows the multi-statement migration file.
    ready = getPool().query(fs.readFileSync(MIGRATION, 'utf8')).catch((err) => { ready = null; throw err; });
  }
  return ready;
}

const PUBLIC_COLUMNS = `"CustomerId", "FullName", "Email", "IsActive", "CreatedAt"`;

async function findByEmail(email) {
  await ensureTable();
  const r = await query(
    `SELECT ${PUBLIC_COLUMNS}, "PasswordHash", "GoogleLinked" FROM "Customers" WHERE "Email" = $1`,
    [email]
  );
  return r.rows[0] || null;
}

async function findById(customerId) {
  await ensureTable();
  const r = await query(`SELECT ${PUBLIC_COLUMNS} FROM "Customers" WHERE "CustomerId" = $1`, [customerId]);
  return r.rows[0] || null;
}

/** Throws a unique violation (23505) when the email is already registered. */
async function create({ fullName, email, passwordHash = null, googleLinked = false }) {
  await ensureTable();
  const r = await query(
    `INSERT INTO "Customers" ("FullName", "Email", "PasswordHash", "GoogleLinked", "LastLoginAt")
     VALUES ($1, $2, $3, $4, now())
     RETURNING ${PUBLIC_COLUMNS}`,
    [fullName, email, passwordHash, googleLinked]
  );
  return r.rows[0];
}

async function markGoogleLinked(customerId) {
  await query(`UPDATE "Customers" SET "GoogleLinked" = TRUE WHERE "CustomerId" = $1`, [customerId]);
}

async function updateLastLogin(customerId) {
  await query(`UPDATE "Customers" SET "LastLoginAt" = now() WHERE "CustomerId" = $1`, [customerId]);
}

module.exports = { ensureTable, findByEmail, findById, create, markGoogleLinked, updateLastLogin };
