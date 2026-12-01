/**
 * npm run db:import            (uses ./WabyLoanDB_postgres.sql — put the file in the project folder first)
 * npm run db:import -- path/to/file.sql
 *
 * Alternative to pasting the script into the Supabase SQL Editor: runs it through the same DATABASE_URL the API
 * uses, so nothing else (psql, pgAdmin) needs to be installed. The script is a single transaction — on any error
 * nothing is created and it is safe to run again.
 *
 * Refuses to run when the tables already exist, so it can never be applied twice by accident.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { getPool, closePool } = require('../src/config/db');

(async () => {
  const file = path.resolve(process.argv[2] || path.join(__dirname, '..', 'WabyLoanDB_postgres.sql'));
  if (!fs.existsSync(file)) {
    console.error(`SQL file not found: ${file}`);
    process.exit(1);
  }
  const client = await getPool().connect();
  try {
    const exists = await client.query(`SELECT to_regclass('public."Banks"') IS NOT NULL AS present`);
    if (exists.rows[0].present) {
      console.error('The "Banks" table already exists in this database — the schema has already been imported. Nothing was changed.');
      process.exitCode = 1;
      return;
    }
    const sqlText = fs.readFileSync(file, 'utf8');
    console.log(`Importing ${path.basename(file)} (${(sqlText.length / 1024 / 1024).toFixed(1)} MB) ...`);
    const started = Date.now();
    await client.query(sqlText); // simple-query protocol: the whole multi-statement script, inside its own BEGIN/COMMIT
    console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s. Run "npm run db:check" to see the row counts.`);
  } catch (err) {
    console.error('Import FAILED — nothing was created (the script runs as one transaction):', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await closePool();
  }
})();
