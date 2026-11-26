/**
 * npm run db:migrate                         (runs every file in database/migrations/, oldest first)
 * npm run db:migrate -- database/migrations/2026-10-20_loan_categories.sql
 *
 * Applies schema/data migrations to the EXISTING database behind DATABASE_URL (your live Supabase project) without
 * touching the data already there. Each file records itself in "SchemaMigrations" when it runs (also when you paste it
 * into the Supabase SQL Editor instead), and files already recorded there are skipped — so this is safe to run after
 * every pull. Each file runs as one transaction: on any error nothing in that file is changed.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { getPool, closePool } = require('../src/config/db');

(async () => {
  const dir = path.join(__dirname, '..', 'database', 'migrations');
  const files = process.argv[2]
    ? [path.resolve(process.argv[2])]
    : fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => path.join(dir, f));
  if (!files.length) { console.log('No migration files found.'); return; }
  const client = await getPool().connect();
  client.on('notice', (n) => console.log(`  notice: ${n.message}`));
  try {
    const exists = await client.query(`SELECT to_regclass('public."MasterLoanCategories"') IS NOT NULL AS present`);
    if (!exists.rows[0].present) {
      console.error('This database has no Waby Loan tables yet. For a new, empty database run "npm run db:import" (the full script) instead.');
      process.exitCode = 1;
      return;
    }
    const tracked = await client.query(`SELECT to_regclass('public."SchemaMigrations"') IS NOT NULL AS present`);
    const applied = new Set(tracked.rows[0].present
      ? (await client.query(`SELECT "Name" FROM "SchemaMigrations"`)).rows.map((r) => r.Name)
      : []);
    for (const file of files) {
      const name = path.basename(file, '.sql');
      if (applied.has(name) && !process.argv[2]) { console.log(`Skipping ${name} (already applied)`); continue; }
      process.stdout.write(`Applying ${path.basename(file)} ...\n`);
      await client.query(fs.readFileSync(file, 'utf8'));
      console.log('  done');
    }
  } catch (err) {
    console.error('Migration FAILED — that file changed nothing (it runs as one transaction):', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await closePool();
  }
})();
