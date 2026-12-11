/**
 * npm run db:check
 *
 * Verifies the database behind DATABASE_URL is ready for the API: connection works, the citext extension is
 * installed, all 35 tables exist (33 from SQL Server + RateLimitCounters + SchemaMigrations), and prints each table's row count (compare with the "seed rows" list in
 * WabyLoanDB_postgres.sql). Read-only — changes nothing.
 */
require('dotenv').config();
const { query, closePool } = require('../src/config/db');

const EXPECTED_TABLES = [
  'AuditLog', 'BankAllowedSectors', 'BankMaxTermsByCategory', 'BankRemarks', 'Banks', 'CompanyEntries', 'CompanyLists',
  'EntityTranslations', 'Leads', 'LoanProducts', 'MasterBankTypes', 'MasterBenchmarkRates', 'MasterCollateralTypes',
  'MasterCurrencies', 'MasterDocChargeBasis', 'MasterGenders', 'MasterGuarantorTerms', 'MasterInsuranceTypes',
  'MasterInterestRateTypes', 'MasterLeadStatuses', 'MasterLoanCategories', 'MasterOccupations', 'MasterProductStatuses',
  'MasterRoles', 'MasterSectors', 'ProductInterestRateTiers', 'ProductRemarks', 'ProductTargetOccupations',
  'SectorDtiRates', 'SectorOccupationIncomePolicies', 'SystemSettings', 'SystemSettingsRetired', 'Users',
  'RateLimitCounters', 'SchemaMigrations', // PostgreSQL only (shared rate limits, applied migrations)
];

(async () => {
  try {
    const v = await query('SELECT version() AS v, current_database() AS db');
    console.log(`Connected: ${v.rows[0].db} — ${v.rows[0].v.split(',')[0]}`);

    const ext = await query(`SELECT extversion FROM pg_extension WHERE extname = 'citext'`);
    console.log(ext.rows.length ? `citext extension: installed (${ext.rows[0].extversion})` : 'citext extension: MISSING — run WabyLoanDB_postgres.sql first');

    const t = await query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`);
    const present = new Set(t.rows.map((r) => r.table_name));
    const missing = EXPECTED_TABLES.filter((name) => !present.has(name));
    let total = 0;
    for (const name of EXPECTED_TABLES.filter((n) => present.has(n))) {
      const c = await query(`SELECT COUNT(*) AS n FROM "${name}"`);
      total += c.rows[0].n;
      console.log(`  ${name.padEnd(32)} ${String(c.rows[0].n).padStart(5)}`);
    }
    console.log(`Tables: ${present.size} found, ${missing.length} missing${missing.length ? ' -> ' + missing.join(', ') : ''}. Rows: ${total}.`);

    // Products are priced only from ProductInterestRateTiers: an active product with no active tier can never be offered.
    if (present.has('LoanProducts') && present.has('ProductInterestRateTiers')) {
      const unpriced = await query(`
        SELECT p."ProductId", p."BankId", p."Name"
        FROM "LoanProducts" p
        WHERE p."IsActive" = TRUE AND p."IsDeleted" = FALSE
          AND NOT EXISTS (SELECT 1 FROM "ProductInterestRateTiers" t WHERE t."ProductId" = p."ProductId" AND t."IsActive" = TRUE)
        ORDER BY p."ProductId"`);
      if (unpriced.rows.length) {
        console.log(`WARNING: ${unpriced.rows.length} active product(s) have no interest rate tiers and will never be offered:`);
        for (const r of unpriced.rows) console.log(`  ProductId ${r.ProductId} (bank ${r.BankId}) ${r.Name}`);
      } else {
        console.log('Interest rates: every active product has at least one rate tier.');
      }
    }
    process.exitCode = missing.length || !ext.rows.length ? 1 : 0;
  } catch (err) {
    console.error('Database check FAILED:', err.message);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
})();
