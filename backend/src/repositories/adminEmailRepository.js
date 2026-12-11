/**
 * "AdminEmails": the allow-list of website accounts that may open the admin console (/admin/).
 */
const fs = require('fs');
const path = require('path');
const { query, getPool } = require('../config/db');

const MIGRATION = path.join(__dirname, '..', '..', 'database', 'migrations', '2026-12-11_admin_emails.sql');

let ready = null;
/** Creates the table on first use (the migration is idempotent), so a deploy needs no manual SQL step. */
function ensureTable() {
  if (!ready) {
    ready = getPool().query(fs.readFileSync(MIGRATION, 'utf8')).catch((err) => { ready = null; throw err; });
  }
  return ready;
}

async function isAdminEmail(email) {
  if (!email) return false;
  await ensureTable();
  const r = await query(`SELECT 1 FROM "AdminEmails" WHERE "Email" = $1`, [String(email).trim().toLowerCase()]);
  return r.rowCount > 0;
}

module.exports = { ensureTable, isAdminEmail };
