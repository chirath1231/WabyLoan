const { query, params, NOW, TODAY } = require('../config/db');

/** Flat list for the admin Banks tab — one row per bank, no nested collections. */
async function getAllBanks({ includeInactive = false } = {}) {
  const result = await query(`
    SELECT b."BankId", b."BankCode", b."Name", b."ShortName", bt."Code" AS "BankType",
           b."Active", b."Sponsored", b."LogoUrl", b."WebsiteUrl", b."Email", b."Hotline",
           b."Phone", b."WhatsApp", b."Address", b."BranchLocatorUrl", b."BrandColor",
           b."BaseRate", b."DocChargePct", b."DocChargeMin", b."DocChargeCap", b."RatesEffectiveDate"
    FROM "Banks" b
    JOIN "MasterBankTypes" bt ON bt."BankTypeId" = b."BankTypeId"
    WHERE b."IsDeleted" = FALSE ${includeInactive ? '' : 'AND b."Active" = TRUE'}
    ORDER BY b."Name"
  `);
  return result.rows;
}

/**
 * Full detail for one bank, assembled from its own base row plus three
 * child collections. Fetched as separate queries and joined in JS rather
 * than one giant SQL join — avoids duplicate-row fan-out and is much easier
 * to read than a nested JSON aggregate for a boilerplate like this.
 *
 * publicOnly=true (anonymous callers): an inactive bank is treated as not found. The caller also trims the row with
 * services/publicProjection.js; the SQL filter is what stops an inactive bank being fetched by id.
 */
async function getBankById(bankId, { publicOnly = false } = {}) {
  const bankResult = await query(
    `SELECT b.*, bt."Code" AS "BankTypeCode"
     FROM "Banks" b
     JOIN "MasterBankTypes" bt ON bt."BankTypeId" = b."BankTypeId"
     WHERE b."BankId" = $1 AND b."IsDeleted" = FALSE${publicOnly ? ' AND b."Active" = TRUE' : ''}`,
    [bankId]
  );
  const bank = bankResult.rows[0];
  if (!bank) return null;

  const [maxTerms, allowedSectors, remarks] = await Promise.all([
    query(
      `SELECT lc."Code" AS "CategoryCode", t."MaxTermYears"
       FROM "BankMaxTermsByCategory" t
       JOIN "MasterLoanCategories" lc ON lc."LoanCategoryId" = t."LoanCategoryId"
       WHERE t."BankId" = $1`,
      [bankId]
    ),
    query(
      `SELECT s."Code" AS "SectorCode"
       FROM "BankAllowedSectors" a
       JOIN "MasterSectors" s ON s."SectorId" = a."SectorId"
       WHERE a."BankId" = $1`,
      [bankId]
    ),
    query(`SELECT "RemarkText" FROM "BankRemarks" WHERE "BankId" = $1 ORDER BY "SortOrder"`, [bankId]),
  ]);

  return {
    ...bank,
    maxTermYearsByCategory: Object.fromEntries(
      maxTerms.rows.map((r) => [r.CategoryCode, r.MaxTermYears])
    ),
    allowedSectors: allowedSectors.rows.map((r) => r.SectorCode),
    remarks: remarks.rows.map((r) => r.RemarkText),
  };
}

async function createBank(data, createdBy) {
  const result = await query(
    `INSERT INTO "Banks" ("BankCode", "Name", "ShortName", "BankTypeId", "CreatedBy")
     VALUES ($1, $2, $3, (SELECT "BankTypeId" FROM "MasterBankTypes" WHERE "Code" = $4), $5)
     RETURNING "BankId"`,
    [data.bankCode, data.name, data.shortName, data.bankType, createdBy]
  );
  return result.rows[0].BankId;
}

/**
 * Partial update — only fields present in `data` are touched, matching how
 * the admin edit drawer sends only what changed. Column list stays explicit
 * (no dynamic SQL built from arbitrary keys) to avoid SQL injection via
 * attacker-controlled column names.
 */
async function updateBank(bankId, data, updatedBy) {
  const p = params();
  const setClauses = [`"UpdatedAt" = ${NOW}`, `"UpdatedBy" = ${p.add(updatedBy)}`];
  const fieldMap = {
    name: 'Name',
    shortName: 'ShortName',
    active: 'Active',
    sponsored: 'Sponsored',
    logoUrl: 'LogoUrl', // holds a base64 data URI from the logo-upload feature, easily tens of KB — a text column, unbounded
    websiteUrl: 'WebsiteUrl',
    email: 'Email',
    hotline: 'Hotline',
    phone: 'Phone',
    whatsapp: 'WhatsApp',
    address: 'Address',
    branchLocatorUrl: 'BranchLocatorUrl',
    brandColor: 'BrandColor',
    baseRate: 'BaseRate',
    docChargePct: 'DocChargePct',
    docChargeMin: 'DocChargeMin',
    docChargeCap: 'DocChargeCap',
  };
  const booleanFields = new Set(['active', 'sponsored']);

  // If baseRate is actually being changed (not just passed through unchanged, as
  // the current admin drawer does — it has no live editor for this field, but the
  // API itself must not assume that stays true forever), stamp RatesEffectiveDate
  // to today, same as an individual product's rate changing. Requires reading the
  // current value first, since "baseRate present in the payload" alone doesn't
  // mean it's actually different from what's already on file.
  if (data.baseRate !== undefined) {
    const current = await query(`SELECT "BaseRate" FROM "Banks" WHERE "BankId" = $1`, [bankId]);
    const currentBaseRate = current.rows[0]?.BaseRate;
    if (currentBaseRate != null && Number(currentBaseRate) !== Number(data.baseRate)) {
      setClauses.push(`"RatesEffectiveDate" = ${TODAY}`);
    }
  }

  for (const [key, column] of Object.entries(fieldMap)) {
    if (data[key] !== undefined) {
      const value = booleanFields.has(key) && data[key] !== null ? !!data[key] : data[key];
      setClauses.push(`"${column}" = ${p.add(value)}`);
    }
  }

  await query(`UPDATE "Banks" SET ${setClauses.join(', ')} WHERE "BankId" = ${p.add(bankId)}`, p.values);
}

/** Returns the names of any non-deleted products still belonging to this
 * bank, or an empty array if none — same orphan-prevention pattern used for
 * occupations, sectors, and company lists. softDeleteBank() below has no
 * dependency check of its own, so the controller calls this first. */
async function findProductsUsingBank(bankId) {
  const result = await query(
    `SELECT "Name" FROM "LoanProducts" WHERE "BankId" = $1 AND "IsDeleted" = FALSE`,
    [bankId]
  );
  return result.rows.map((r) => r.Name);
}

async function softDeleteBank(bankId) {
  await query(`UPDATE "Banks" SET "IsDeleted" = TRUE, "UpdatedAt" = ${NOW} WHERE "BankId" = $1`, [bankId]);
}

module.exports = { getAllBanks, getBankById, createBank, updateBank, findProductsUsingBank, softDeleteBank };
