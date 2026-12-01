const { query, withTransaction, isUniqueViolation, NOW } = require('../config/db');
const { ApiError } = require('../middleware/errorHandler');

/**
 * Every dropdown/enum the front-end used to hardcode now reads from one of
 * these lookup tables. Callers should cache these aggressively (they change
 * rarely) — see services/masterDataCache.js.
 */

async function getSectors() {
  const result = await query(`
    SELECT "SectorId", "Code", "Label", "SortOrder"
    FROM "MasterSectors"
    WHERE "IsActive" = TRUE AND "IsDeleted" = FALSE
    ORDER BY "SortOrder"
  `);
  return result.rows;
}

/** Admin-management view — mirrors getAllOccupationsForAdmin()'s reasoning:
 * shows every non-deleted sector, active AND inactive, so the admin console can
 * see and re-activate a currently-disabled one. */
async function getAllSectorsForAdmin() {
  const result = await query(`
    SELECT "SectorId", "Code", "Label", "SortOrder", "IsActive"
    FROM "MasterSectors"
    WHERE "IsDeleted" = FALSE
    ORDER BY "SortOrder", "Label"
  `);
  return result.rows;
}

/** Code is required only at creation, exactly like createOccupation() — every
 * product's EligibleSectorId resolution, VALID_SECTOR_CODES-equivalent checks,
 * and the applicant-facing sector dropdown are all built on Code as the stable
 * identifier. Letting it be renamed later would silently reshape which existing
 * products and applicants match which sector. A newly-created sector has no
 * special income-calculation behavior of its own (the self-employed and
 * government/semi-government special cases in computeBaseIncome() /
 * fixedDeductionsTotal() are matched by these specific existing codes) — it
 * gets the standard salaried-applicant flow unless that engine code is
 * separately extended to recognize it. */
async function createSector(data, createdBy) {
  const code = slugifyCode(data.code || data.label);
  if (!code) {
    throw new Error('Could not generate a valid code from the label provided.');
  }
  const maxSort = await query(`SELECT COALESCE(MAX("SortOrder"), 0) AS "MaxSort" FROM "MasterSectors"`);
  let sectorId;
  try {
    const result = await query(`
        INSERT INTO "MasterSectors" ("Code", "Label", "SortOrder", "CreatedBy")
        VALUES ($1, $2, $3, $4)
        RETURNING "SectorId"
      `, [code, data.label, maxSort.rows[0].MaxSort + 1, createdBy]);
    sectorId = result.rows[0].SectorId;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ApiError(409, `A sector with this name or code already exists. Please try a different name.`);
    }
    throw err;
  }
  // Seeds a fail-closed (both false) policy row for every existing occupation —
  // matches how a sector×occupation pair with no row is already treated
  // everywhere else, made explicit here so this new sector shows up in the
  // matrix immediately rather than looking empty until each cell is touched.
  await query(`
    INSERT INTO "SectorOccupationIncomePolicies" ("SectorId", "OccupationId", "OtAllowed", "OtherIncomeAllowed", "CreatedBy")
    SELECT $1::int, o."OccupationId", FALSE, FALSE, 'auto_seeded_on_sector_create'
    FROM "MasterOccupations" o WHERE o."IsDeleted" = FALSE
  `, [sectorId]);
  return { sectorId, code };
}

/** Updates Label, SortOrder, and IsActive only — Code is immutable after
 * creation, same reasoning as updateOccupation(). */
async function updateSector(sectorId, data, updatedBy) {
  await query(`
      UPDATE "MasterSectors"
      SET "Label" = $2, "IsActive" = $3, "UpdatedAt" = ${NOW}, "UpdatedBy" = $4
      WHERE "SectorId" = $1
    `, [sectorId, data.label, data.isActive !== false, updatedBy]);
}

/** Returns the names of any non-deleted products still restricted to this
 * sector, or an empty array if none — checked before delete for the same
 * orphan-prevention reason as findProductsUsingOccupation(). */
async function findProductsUsingSector(sectorId) {
  const result = await query(`
    SELECT "Name" FROM "LoanProducts" WHERE "EligibleSectorId" = $1 AND "IsDeleted" = FALSE
  `, [sectorId]);
  return result.rows.map((r) => r.Name);
}

async function softDeleteSector(sectorId) {
  await query(`
    UPDATE "MasterSectors" SET "IsDeleted" = TRUE, "UpdatedAt" = ${NOW} WHERE "SectorId" = $1
  `, [sectorId]);
}

async function getOccupations() {
  const result = await query(`
    SELECT "OccupationId", "Code", "Label", "IsSpecialScheme", "SortOrder"
    FROM "MasterOccupations"
    WHERE "IsActive" = TRUE AND "IsDeleted" = FALSE
    ORDER BY "SortOrder"
  `);
  return result.rows;
}

/**
 * Admin-management view of occupations — unlike getOccupations() above (which
 * powers the public Step 2 dropdown and only ever shows active ones), this
 * returns every non-deleted row, active AND inactive, since the admin console
 * needs to see and re-activate a currently-disabled occupation.
 */
async function getAllOccupationsForAdmin() {
  const result = await query(`
    SELECT "OccupationId", "Code", "Label", "IsSpecialScheme", "SortOrder", "IsActive"
    FROM "MasterOccupations"
    WHERE "IsDeleted" = FALSE
    ORDER BY "SortOrder", "Label"
  `);
  return result.rows;
}

/**
 * Code is deliberately required only here, at creation — updateOccupation()
 * below never touches it. Code is the stable identifier every product's
 * ProductTargetOccupations link and the eligibility engine's occupation
 * matching are built on; letting it be freely renamed later would silently
 * reshape which existing products match which occupations. Label, by
 * contrast, is purely cosmetic and safe to change anytime.
 */
/** Normalizes any input into a safe Code value: lowercase, trimmed, spaces/
 * punctuation collapsed to single underscores. Applied server-side as a defensive
 * safety net even though the front-end already generates a clean slug from the
 * Label — anyone calling this API directly (Postman, a future integration) should
 * get the same safe, consistent Code format rather than whatever raw string they
 * happened to send. */
function slugifyCode(input) {
  return String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
}

/**
 * Code is deliberately required only here, at creation — updateOccupation()
 * below never touches it. Code is the stable identifier every product's
 * ProductTargetOccupations link and the eligibility engine's occupation
 * matching are built on; letting it be freely renamed later would silently
 * reshape which existing products match which occupations. Label, by
 * contrast, is purely cosmetic and safe to change anytime.
 */
async function createOccupation(data, createdBy) {
  const code = slugifyCode(data.code || data.label);
  if (!code) {
    throw new Error('Could not generate a valid code from the label provided.');
  }
  const maxSort = await query(`SELECT COALESCE(MAX("SortOrder"), 0) AS "MaxSort" FROM "MasterOccupations"`);
  try {
    const result = await query(`
        INSERT INTO "MasterOccupations" ("Code", "Label", "IsSpecialScheme", "SortOrder", "CreatedBy")
        VALUES ($1, $2, $3, $4, $5)
        RETURNING "OccupationId"
      `, [code, data.label, !!data.isSpecialScheme, maxSort.rows[0].MaxSort + 1, createdBy]);
    return { occupationId: result.rows[0].OccupationId, code };
  } catch (err) {
    // PostgreSQL error 23505 = unique constraint violation. Since Code is now
    // auto-generated from Label rather than admin-typed, two similar labels
    // (e.g. "Doctor" and "doctor ") can collide — surface a clear, actionable
    // message instead of letting the raw SQL error reach the client.
    if (isUniqueViolation(err)) {
      throw new ApiError(409, `An occupation with this name or code already exists. Please try a different name.`);
    }
    throw err;
  }
}

/** Updates Label, IsSpecialScheme, and IsActive only — see createOccupation()'s
 * comment on why Code is intentionally immutable after creation.
 *
 * Partial-update safe: a field the caller did not send is left exactly as it is in the database
 * (previously a missing isSpecialScheme was coerced to false, so ANY client that omitted it silently
 * switched the scheme off). Returns the row as actually stored, or null when no such occupation exists
 * (previously a wrong id was a silent no-op reported as success). */
async function updateOccupation(occupationId, data, updatedBy) {
  const has = (v) => v !== undefined && v !== null;
  const result = await query(`
      UPDATE "MasterOccupations"
      SET "Label" = COALESCE($2::text, "Label"),
          "IsSpecialScheme" = COALESCE($3::boolean, "IsSpecialScheme"),
          "IsActive" = COALESCE($4::boolean, "IsActive"),
          "UpdatedAt" = ${NOW}, "UpdatedBy" = $5
      WHERE "OccupationId" = $1 AND "IsDeleted" = FALSE
      RETURNING "OccupationId", "Code", "Label", "IsSpecialScheme", "IsActive"
    `, [occupationId, has(data.label) && String(data.label).trim() !== '' ? String(data.label).trim() : null, has(data.isSpecialScheme) ? !!data.isSpecialScheme : null, has(data.isActive) ? !!data.isActive : null, updatedBy]);
  return result.rows && result.rows[0] ? result.rows[0] : null;
}

/** Returns the names of any non-deleted products still targeting this occupation,
 * or an empty array if none — checked before delete so a still-referenced
 * occupation can't be silently orphaned or throw an opaque FK error. */
async function findProductsUsingOccupation(occupationId) {
  const result = await query(`
    SELECT p."Name"
    FROM "ProductTargetOccupations" pto
    JOIN "LoanProducts" p ON p."ProductId" = pto."ProductId"
    WHERE pto."OccupationId" = $1 AND p."IsDeleted" = FALSE
  `, [occupationId]);
  return result.rows.map((r) => r.Name);
}

async function softDeleteOccupation(occupationId) {
  await query(`
    UPDATE "MasterOccupations" SET "IsDeleted" = TRUE, "UpdatedAt" = ${NOW} WHERE "OccupationId" = $1
  `, [occupationId]);
}

/* ---------------------------------------------------------------------------------------------------------------------
 * Loan categories ("MasterLoanCategories")
 *   IsActive = FALSE  -> hidden from Step 1 and rejected by the API
 *   IsEnabled = FALSE -> shown on Step 1 as a frozen "Coming Soon" card; rejected by the API (evaluate, lead profile)
 *   IsSystem = TRUE   -> built in: Code and FormProfile are permanent and the row can never be deleted
 *   FormProfile       -> which Step 2-4 form the page builds. Admin-created categories are always 'standard'.
 * The eligibility engine is not configured from here: it only matches products by Code, which is why an admin can add a
 * category without touching any calculation.
 * ------------------------------------------------------------------------------------------------------------------- */
const FORM_PROFILES = ['standard', 'housing', 'vehicle', 'pension', 'business'];
const ICON_RE = /^fa-[a-z0-9]+(-[a-z0-9]+)*$/;          // a Font Awesome class name, e.g. fa-wallet (also enforced by a CHECK constraint)
const CATEGORY_COLUMNS = '"LoanCategoryId", "Code", "Label", "Description", "IconClass", "FormProfile", "IsSystem", "IsEnabled", "IsActive", "SortOrder"';
const CATEGORY_LIMITS = { label: 100, description: 500, icon: 60 };

/** Public list for Step 1 and every category dropdown: active categories only, in the admin's order. */
async function getLoanCategories() {
  const result = await query(`
    SELECT ${CATEGORY_COLUMNS}
    FROM "MasterLoanCategories"
    WHERE "IsActive" = TRUE
    ORDER BY "SortOrder", "LoanCategoryId"
  `);
  return result.rows;
}

/** Admin list: every category (active, hidden, coming soon) plus how many products and leads use each. */
async function getAllLoanCategoriesForAdmin() {
  const result = await query(`
    SELECT c."LoanCategoryId", c."Code", c."Label", c."Description", c."IconClass", c."FormProfile", c."IsSystem", c."IsEnabled", c."IsActive", c."SortOrder",
           (SELECT COUNT(*) FROM "LoanProducts" p WHERE p."LoanCategoryId" = c."LoanCategoryId" AND p."IsDeleted" = FALSE) AS "ProductCount",
           (SELECT COUNT(*) FROM "Leads" l WHERE l."LoanCategoryId" = c."LoanCategoryId") AS "LeadCount"
    FROM "MasterLoanCategories" c
    ORDER BY c."SortOrder", c."LoanCategoryId"
  `);
  return result.rows;
}

/** One category by Code (any state), or null. Used to enforce "open for business" on the API. */
async function getLoanCategoryByCode(code) {
  const result = await query(`SELECT ${CATEGORY_COLUMNS} FROM "MasterLoanCategories" WHERE "Code" = $1::citext`, [String(code)]);
  return result.rows[0] || null;
}

async function getLoanCategoryById(id) {
  const result = await query(`SELECT ${CATEGORY_COLUMNS} FROM "MasterLoanCategories" WHERE "LoanCategoryId" = $1`, [id]);
  return result.rows[0] || null;
}

const hasVal = (v) => v !== undefined && v !== null;
function cleanCategoryText(value, field, max, { required = false } = {}) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (!text && required) throw new ApiError(400, `${field} is required.`);
  if (text.length > max) throw new ApiError(400, `${field} is too long: ${text.length} characters, the limit is ${max}.`);
  return text || null;
}
function cleanIcon(value) {
  const icon = String(value == null ? '' : value).trim().toLowerCase();
  if (!icon) return null;
  if (icon.length > CATEGORY_LIMITS.icon || !ICON_RE.test(icon)) throw new ApiError(400, 'Icon must be a Font Awesome class such as fa-wallet (letters, digits and hyphens only).');
  return icon;
}

/** Creates an admin-defined category. Always FormProfile 'standard', never a system row, and CLOSED ("Coming Soon") unless
 * isEnabled:true is sent -- so a new category cannot reach applicants before it has products. Code comes from the label
 * and is permanent. */
async function createLoanCategory(data, createdBy) {
  const label = cleanCategoryText(data.label, 'Name', CATEGORY_LIMITS.label, { required: true });
  const description = hasVal(data.description) ? cleanCategoryText(data.description, 'Description', CATEGORY_LIMITS.description) : null;
  const icon = hasVal(data.iconClass) ? cleanIcon(data.iconClass) : null;
  const code = slugifyCode(data.code || label);
  if (!code) throw new ApiError(400, 'Could not generate a valid code from that name. Use letters or digits.');
  const maxSort = await query(`SELECT COALESCE(MAX("SortOrder"), 0) AS "MaxSort" FROM "MasterLoanCategories"`);
  try {
    const result = await query(
      `INSERT INTO "MasterLoanCategories" ("Code", "Label", "Description", "IconClass", "FormProfile", "IsSystem", "IsEnabled", "IsActive", "SortOrder", "CreatedBy")
       VALUES ($1, $2, $3, $4, 'standard', FALSE, $5, TRUE, $6, $7)
       RETURNING ${CATEGORY_COLUMNS}`,
      [code, label, description, icon || 'fa-layer-group', data.isEnabled === true, maxSort.rows[0].MaxSort + 1, createdBy]
    );
    return result.rows[0];
  } catch (err) {
    if (isUniqueViolation(err)) throw new ApiError(409, 'A loan category with this name or code already exists. Please try a different name.');
    throw err;
  }
}

/** Partial update of Name, Description, Icon, Coming Soon (isEnabled) and Visible (isActive). Code, FormProfile and IsSystem can
 * never change (a different value is refused, not silently ignored). Two rules keep Step 1 usable: Personal Loan can never
 * be hidden or frozen (it is the default and carries the Professional scheme), and at least one category must stay open.
 * Returns the stored row, or null when there is no such category. */
async function updateLoanCategory(id, data, updatedBy) {
  const cur = await getLoanCategoryById(id);
  if (!cur) return null;
  if (hasVal(data.code) && String(data.code) !== cur.Code) throw new ApiError(400, 'The code of a loan category cannot be changed.');
  if (hasVal(data.formProfile) && String(data.formProfile) !== cur.FormProfile) throw new ApiError(400, 'The form type of a loan category cannot be changed.');
  if (hasVal(data.isSystem) && !!data.isSystem !== !!cur.IsSystem) throw new ApiError(400, 'A built-in category cannot be changed into a custom one (or back).');

  const next = {
    label: hasVal(data.label) ? cleanCategoryText(data.label, 'Name', CATEGORY_LIMITS.label, { required: true }) : cur.Label,
    description: hasVal(data.description) ? cleanCategoryText(data.description, 'Description', CATEGORY_LIMITS.description) : cur.Description,
    icon: hasVal(data.iconClass) ? (cleanIcon(data.iconClass) || cur.IconClass) : cur.IconClass,
    enabled: hasVal(data.isEnabled) ? !!data.isEnabled : !!cur.IsEnabled,
    active: hasVal(data.isActive) ? !!data.isActive : !!cur.IsActive,
  };
  const wasOpen = !!cur.IsEnabled && !!cur.IsActive, willBeOpen = next.enabled && next.active;
  if (cur.Code === 'personal' && !willBeOpen) throw new ApiError(400, 'Personal Loan is the default category and cannot be hidden or set to Coming Soon.');
  if (wasOpen && !willBeOpen) {
    const others = await query(
      `SELECT COUNT(*) AS "N" FROM "MasterLoanCategories" WHERE "LoanCategoryId" <> $1 AND "IsEnabled" = TRUE AND "IsActive" = TRUE`,
      [id]
    );
    if (!others.rows[0].N) throw new ApiError(400, 'At least one loan category must stay open for applicants.');
  }
  const result = await query(
    `UPDATE "MasterLoanCategories"
     SET "Label" = $2, "Description" = $3, "IconClass" = $4, "IsEnabled" = $5, "IsActive" = $6,
         "UpdatedAt" = ${NOW}, "UpdatedBy" = $7
     WHERE "LoanCategoryId" = $1
     RETURNING ${CATEGORY_COLUMNS}`,
    [id, next.label, next.description, next.icon, next.enabled, next.active, updatedBy]
  );
  return { before: cur, after: result.rows[0] };
}

/** Sets the Step 1 order. `ids` must be EVERY category id exactly once (a partial list would leave ties). */
async function reorderLoanCategories(ids) {
  if (!Array.isArray(ids) || !ids.length || !ids.every((n) => Number.isInteger(n) && n > 0)) throw new ApiError(400, 'ids must be a list of category ids.');
  if (new Set(ids).size !== ids.length) throw new ApiError(400, 'ids contains the same category twice.');
  const all = (await query(`SELECT "LoanCategoryId" FROM "MasterLoanCategories"`)).rows.map((r) => r.LoanCategoryId);
  if (all.length !== ids.length || !all.every((id) => ids.includes(id))) throw new ApiError(400, 'ids must list every loan category exactly once. Reload the page and try again.');
  await withTransaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      await tx.query(`UPDATE "MasterLoanCategories" SET "SortOrder" = $2 WHERE "LoanCategoryId" = $1`, [ids[i], i + 1]);
    }
  });
}

/** How many products (even soft-deleted ones: the foreign key still points at the category) and leads use a category. */
async function getLoanCategoryUsage(id) {
  const r = await query(
    `SELECT (SELECT COUNT(*) FROM "LoanProducts" WHERE "LoanCategoryId" = $1) AS "Products",
            (SELECT COUNT(*) FROM "Leads" WHERE "LoanCategoryId" = $1) AS "Leads"`,
    [id]
  );
  return { products: r.rows[0].Products, leads: r.rows[0].Leads };
}

/** Hard delete (the caller has already refused system rows and categories in use). Bank term-cap rows go first. */
async function deleteLoanCategory(id) {
  await withTransaction(async (tx) => {
    await tx.query(`DELETE FROM "BankMaxTermsByCategory" WHERE "LoanCategoryId" = $1`, [id]);
    await tx.query(`DELETE FROM "MasterLoanCategories" WHERE "LoanCategoryId" = $1 AND "IsSystem" = FALSE`, [id]);
  });
}

async function getInterestRateTypes() {
  const result = await query(`
    SELECT "InterestRateTypeId", "Code", "Label" FROM "MasterInterestRateTypes" WHERE "IsActive" = TRUE
  `);
  return result.rows;
}

async function getCurrencies() {
  const result = await query(`
    SELECT "CurrencyId", "Code", "Label" FROM "MasterCurrencies" WHERE "IsActive" = TRUE
  `);
  return result.rows;
}

async function getProductStatuses() {
  const result = await query(`
    SELECT "ProductStatusId", "Code", "Label" FROM "MasterProductStatuses" WHERE "IsActive" = TRUE
  `);
  return result.rows;
}

async function getCollateralTypes() {
  const result = await query(`
    SELECT "CollateralTypeId", "Code", "Label" FROM "MasterCollateralTypes" WHERE "IsActive" = TRUE
  `);
  return result.rows;
}

async function getInsuranceTypes() {
  const result = await query(`
    SELECT "InsuranceTypeId", "Code", "Label" FROM "MasterInsuranceTypes" WHERE "IsActive" = TRUE
  `);
  return result.rows;
}

async function getGuarantorTerms() {
  const result = await query(`
    SELECT "GuarantorTermId", "Code", "Label", "RequiredCount" FROM "MasterGuarantorTerms" WHERE "IsActive" = TRUE
  `);
  return result.rows;
}

async function getSystemSettings() {
  const result = await query(`
    SELECT "SettingKey", "SettingValue", "DataType", "Description", "UpdatedAt", "UpdatedBy" FROM "SystemSettings"
  `);
  // Coerce to the right JS type here so callers never juggle strings for numbers/bits.
  // _meta is additive, not a shape change to the existing flat key->value map —
  // every current caller that reads settings.DefaultRetirementAge etc. directly
  // keeps working unchanged; _meta[key] is only read by something that
  // specifically needs per-setting audit info (currently just the AWPLR
  // dashboard panel's "last updated" badge).
  const settings = { _meta: {} };
  for (const row of result.rows) {
    let value = row.SettingValue;
    if (row.DataType === 'int') value = parseInt(value, 10);
    else if (row.DataType === 'decimal') value = parseFloat(value);
    else if (row.DataType === 'bit') value = value === '1' || value === 'true';
    settings[row.SettingKey] = value;
    settings._meta[row.SettingKey] = { updatedAt: row.UpdatedAt, updatedBy: row.UpdatedBy };
  }
  return settings;
}

/** Updates one or more SystemSettings rows at once, e.g.
 * { DefaultRetirementAge: 60, LoanRoundingStep: 50000, FeatureFlag_BusinessLoanEnabled: false }.
 * Only touches keys actually present in the input, leaving every other setting
 * untouched — a partial update (just a feature flag toggle) never has to resend
 * every other setting. Unknown keys (a typo, a stale front-end field name) are
 * silently ignored rather than inserted as new rows, since SystemSettings' keys
 * are meant to be a fixed, known set defined by the schema/seed data, not
 * something arbitrary client input should be able to expand.
 * Booleans are stored as '1'/'0' to match the original seed data's convention;
 * everything else is stored as its plain string form, and getSystemSettings()'s
 * DataType-based coercion on read is what turns it back into a number/boolean. */
/** Updates whichever of the given settings have genuinely changed, and
 * returns exactly that subset as [{ key, oldValue, newValue }] so the caller
 * (masterDataController.updateSystemSettings) can log an accurate,
 * non-misleading audit entry — or none at all when nothing actually changed.
 *
 * This matters for two separate reasons, not just audit noise: (1) the
 * frontend's Settings page submits one PUT per field via saveSystemSetting(),
 * but always for every field on the form regardless of which one the admin
 * actually edited — without this diff check, saving one real change produced
 * five audit rows, one per field, four of them for values that never moved.
 * (2) Touching UpdatedAt/UpdatedBy unconditionally would also corrupt the
 * AWPLR "last updated" badge on the Dashboard — resubmitting CurrentAWPLR
 * unchanged alongside an edit to some other field would make that badge claim
 * AWPLR was "just updated" when it genuinely wasn't touched.
 *
 * Comparison is done as strings (matching how SettingValue is actually stored
 * — NVARCHAR regardless of the setting's logical type), after the same
 * boolean->'1'/'0' normalization the write path already applies, so a
 * same-value resubmission in a different JS type (e.g. the number 11 vs the
 * string "11") is correctly treated as unchanged rather than a false-positive
 * diff. */
async function updateSystemSettings(settings, updatedBy) {
  const keys = Object.keys(settings);
  if (keys.length === 0) return [];

  const currentResult = await query(
    `SELECT "SettingKey", "SettingValue" FROM "SystemSettings" WHERE "SettingKey" = ANY($1::citext[])`,
    [keys]
  );
  const currentByKey = new Map(currentResult.rows.map(r => [r.SettingKey, r.SettingValue]));

  const changes = [];
  for (const key of keys) {
    const rawValue = settings[key];
    const newValue = typeof rawValue === 'boolean' ? (rawValue ? '1' : '0') : String(rawValue);
    const oldValue = currentByKey.get(key);
    if (oldValue === newValue) continue; // genuinely unchanged -- no write, no timestamp touch, no audit entry
    await query(`
        UPDATE "SystemSettings"
        SET "SettingValue" = $2, "UpdatedAt" = ${NOW}, "UpdatedBy" = $3
        WHERE "SettingKey" = $1
      `, [key, newValue, updatedBy]);
    changes.push({ key, oldValue, newValue });
  }
  return changes;
}

/** The CBSL benchmark rates (Weekly / Monthly / 6-Month / Annual AWPLR), in display order. */
async function getBenchmarkRates() {
  const result = await query(`
    SELECT "BenchmarkRateId", "Code", "Label", "RateValue", "AsOfDate", "IsConfirmed", "IsActive", "SortOrder", "UpdatedAt", "UpdatedBy"
    FROM "MasterBenchmarkRates"
    ORDER BY "SortOrder", "Label"
  `);
  return result.rows;
}

/** Validates + normalises one submitted benchmark row. Throws ApiError(400) with a message naming the row. */
function normaliseBenchmarkUpdate(item) {
  if (!item || typeof item.code !== 'string' || !item.code) throw new ApiError(400, 'Each benchmark update needs a code.');
  const out = { code: item.code };
  if (item.rateValue !== undefined) {
    if (item.rateValue === null || item.rateValue === '') out.rateValue = null;
    else {
      const n = Number(item.rateValue);
      if (!Number.isFinite(n) || n <= 0 || n >= 100) throw new ApiError(400, `${item.code}: the rate must be a number above 0 and below 100 (or empty to unset it).`);
      out.rateValue = Math.round(n * 1000) / 1000;
    }
  }
  if (item.asOfDate !== undefined) {
    if (item.asOfDate === null || item.asOfDate === '') out.asOfDate = null;
    else {
      const d = new Date(item.asOfDate);
      if (isNaN(d.getTime())) throw new ApiError(400, `${item.code}: the as-of date is not a valid date.`);
      out.asOfDate = d;
    }
  }
  if (item.isConfirmed !== undefined) {
    if (typeof item.isConfirmed !== 'boolean') throw new ApiError(400, `${item.code}: isConfirmed must be true or false.`);
    out.isConfirmed = item.isConfirmed;
  }
  return out;
}

/** Updates the benchmark rows in `updates` ([{ code, rateValue?, asOfDate?, isConfirmed? }]) in ONE transaction and
 * returns only what actually changed, as [{ code, label, field changes }] for the audit log. A field that is not in
 * the update, or equals what is stored, is left alone (so saving the page with one edited row never touches the
 * other three rows' "last updated" stamps). Validation runs for every row BEFORE anything is written, so a bad row
 * rejects the whole save.
 *
 * Editing a rate or its as-of date marks the row confirmed unless the caller says otherwise: an admin typing a
 * figure in has, by doing so, reviewed it. The benchmark rates live only in
 * MasterBenchmarkRates; the retired SystemSettings.CurrentAWPLR row is no longer written. */
async function updateBenchmarkRates(updates, updatedBy) {
  if (!Array.isArray(updates) || updates.length === 0) throw new ApiError(400, 'No benchmark rates were provided.');
  const normalised = updates.map(normaliseBenchmarkUpdate);
  const seen = new Set();
  for (const u of normalised) {
    if (seen.has(u.code)) throw new ApiError(400, `${u.code} appears more than once.`);
    seen.add(u.code);
  }

  return withTransaction(async (transaction) => {
    const current = await transaction.query(`SELECT "BenchmarkRateId", "Code", "Label", "RateValue", "AsOfDate", "IsConfirmed" FROM "MasterBenchmarkRates"`);
    const byCode = new Map(current.rows.map(r => [r.Code, r]));
    for (const u of normalised) if (!byCode.has(u.code)) throw new ApiError(404, `Unknown benchmark rate "${u.code}".`);

    const sameDay = (a, b) => (a ? new Date(a).toISOString().slice(0, 10) : null) === (b ? new Date(b).toISOString().slice(0, 10) : null);
    const changes = [];
    for (const u of normalised) {
      const row = byCode.get(u.code);
      const rateChanged = u.rateValue !== undefined && (u.rateValue === null ? row.RateValue !== null : Number(row.RateValue) !== u.rateValue);
      const dateChanged = u.asOfDate !== undefined && !sameDay(row.AsOfDate, u.asOfDate);
      let newConfirmed = u.isConfirmed !== undefined ? u.isConfirmed : (rateChanged || dateChanged ? true : !!row.IsConfirmed);
      // clearing a rate leaves nothing to confirm
      const newRate = u.rateValue !== undefined ? u.rateValue : (row.RateValue === null ? null : Number(row.RateValue));
      if (newRate === null) newConfirmed = false;
      const confirmChanged = newConfirmed !== !!row.IsConfirmed;
      if (!rateChanged && !dateChanged && !confirmChanged) continue;

      await transaction.query(`
          UPDATE "MasterBenchmarkRates"
          SET "RateValue" = $2::numeric, "AsOfDate" = $3::timestamp, "IsConfirmed" = $4, "UpdatedAt" = ${NOW}, "UpdatedBy" = $5
          WHERE "BenchmarkRateId" = $1
        `, [row.BenchmarkRateId, newRate, u.asOfDate !== undefined ? u.asOfDate : row.AsOfDate, newConfirmed, updatedBy]);
      changes.push({
        code: row.Code, label: row.Label,
        oldRate: row.RateValue === null ? null : Number(row.RateValue), newRate,
        oldConfirmed: !!row.IsConfirmed, newConfirmed,
      });
    }

    return changes;
  });
}

/** How many live (non-deleted) products currently float on each benchmark, plus how many variable-tier products have
 * none chosen (they use the default). Feeds the "N products use this" figure on the Dashboard / Settings cards. */
async function getBenchmarkUsage() {
  const result = await query(`
    SELECT br."Code", COUNT(DISTINCT p."ProductId") AS "ProductCount"
    FROM "MasterBenchmarkRates" br
    LEFT JOIN "LoanProducts" p ON p."BenchmarkRateId" = br."BenchmarkRateId" AND p."IsDeleted" = FALSE
    GROUP BY br."Code"
  `);
  const usage = {};
  for (const r of result.rows) usage[r.Code] = r.ProductCount;
  return usage;
}

async function getSectorDtiRates() {
  const result = await query(`
    SELECT s."Code" AS "SectorCode", d."MaxDtiPercent"
    FROM "SectorDtiRates" d
    JOIN "MasterSectors" s ON s."SectorId" = d."SectorId"
  `);
  const rates = {};
  for (const row of result.rows) {
    rates[row.SectorCode] = row.MaxDtiPercent;
  }
  return rates;
}

/** Fail-closed by design: a sector with no row here is NOT included in the
 * returned object at all — callers (both this API's own eligibility engine and
 * the front-end) must treat a missing key as {otAllowed:false,
 * otherIncomeAllowed:false}, never default a missing sector to permissive. This
 * matches the explicit policy decision that an unconfigured sector should never
 * silently end up more permissive than an intentionally-restricted one. */
/** Returns the full sector x occupation matrix, keyed as
 * policies[sectorCode][occupationCode] = {otAllowed, otherIncomeAllowed} — codes
 * on both axes, not raw IDs, matching how the rest of the engine (and the
 * applicant's own submitted sector/occupation) already identifies both.
 * Fail-closed by design, same contract the old sector-only table used: a pair
 * with no row here (should be rare after createSector()'s auto-seeding, but
 * possible for an occupation created after a sector already existed) is NOT
 * included in the object at all — callers (this API's own eligibility engine
 * and the front-end) must treat a missing key as fully disallowed, never
 * default it to permissive. */
async function getSectorOccupationIncomePolicies() {
  const result = await query(`
    SELECT s."Code" AS "SectorCode", o."Code" AS "OccupationCode", p."OtAllowed", p."OtherIncomeAllowed"
    FROM "SectorOccupationIncomePolicies" p
    JOIN "MasterSectors" s ON s."SectorId" = p."SectorId"
    JOIN "MasterOccupations" o ON o."OccupationId" = p."OccupationId"
  `);
  const policies = {};
  for (const row of result.rows) {
    if (!policies[row.SectorCode]) policies[row.SectorCode] = {};
    policies[row.SectorCode][row.OccupationCode] = { otAllowed: !!row.OtAllowed, otherIncomeAllowed: !!row.OtherIncomeAllowed };
  }
  return policies;
}

/** Upserts a single (sector, occupation) cell — UPDATE if it exists, INSERT if
 * not (INSERT ... ON CONFLICT on the table's primary key, replacing SQL Server's MERGE) (e.g. an occupation created after this sector was seeded). Both codes
 * must already exist in their respective master tables; a mismatch on either
 * resolves to no rows matched and the write is a safe no-op rather than an
 * orphaned row. */
async function upsertSectorOccupationIncomePolicy(sectorCode, occupationCode, data, updatedBy) {
  await query(`
      INSERT INTO "SectorOccupationIncomePolicies" ("SectorId", "OccupationId", "OtAllowed", "OtherIncomeAllowed", "CreatedBy")
      SELECT s."SectorId", o."OccupationId", $3::boolean, $4::boolean, $5::text
      FROM "MasterSectors" s, "MasterOccupations" o
      WHERE s."Code" = $1::citext AND o."Code" = $2::citext
      ON CONFLICT ("SectorId", "OccupationId") DO UPDATE
        SET "OtAllowed" = EXCLUDED."OtAllowed", "OtherIncomeAllowed" = EXCLUDED."OtherIncomeAllowed",
            "UpdatedAt" = ${NOW}, "UpdatedBy" = $5::text
    `, [sectorCode, occupationCode, !!data.otAllowed, !!data.otherIncomeAllowed, updatedBy]);
}

module.exports = {
  getSectors,
  getAllSectorsForAdmin,
  createSector,
  updateSector,
  findProductsUsingSector,
  softDeleteSector,
  getOccupations,
  getAllOccupationsForAdmin,
  createOccupation,
  updateOccupation,
  findProductsUsingOccupation,
  softDeleteOccupation,
  getLoanCategories,
  getAllLoanCategoriesForAdmin,
  getLoanCategoryByCode,
  getLoanCategoryById,
  createLoanCategory,
  updateLoanCategory,
  reorderLoanCategories,
  getLoanCategoryUsage,
  deleteLoanCategory,
  FORM_PROFILES,
  getInterestRateTypes,
  getCurrencies,
  getProductStatuses,
  getCollateralTypes,
  getInsuranceTypes,
  getGuarantorTerms,
  getSystemSettings,
  updateSystemSettings,
  getBenchmarkRates,
  updateBenchmarkRates,
  getBenchmarkUsage,
  getSectorDtiRates,
  getSectorOccupationIncomePolicies,
  upsertSectorOccupationIncomePolicy,
};
