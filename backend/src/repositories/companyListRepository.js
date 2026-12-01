const { query, withTransaction, NOW } = require('../config/db');

async function getListsByBank(bankId) {
  const listsResult = await query(
    `SELECT "ListId", "BankId", "ListName" FROM "CompanyLists" WHERE "BankId" = $1 AND "IsDeleted" = FALSE`,
    [bankId]
  );
  const lists = listsResult.rows;
  if (lists.length === 0) return [];

  const entriesResult = await query(
    `SELECT "EntryId", "ListId", "CompanyName", "Sector" FROM "CompanyEntries"
     WHERE "ListId" = ANY($1::int[]) AND "IsDeleted" = FALSE
     ORDER BY "CompanyName"`,
    [lists.map((l) => l.ListId)]
  );
  const entriesByList = new Map();
  for (const e of entriesResult.rows) {
    if (!entriesByList.has(e.ListId)) entriesByList.set(e.ListId, []);
    entriesByList.get(e.ListId).push({ entryId: e.EntryId, name: e.CompanyName, sector: e.Sector });
  }
  return lists.map((l) => ({ ...l, entries: entriesByList.get(l.ListId) || [] }));
}

/** Flattened, deduplicated company names across every bank's list — powers the
 * Step 2 employer autocomplete without the front-end needing to know about banks. Public, so it only reflects lists that are
 * live: a deleted list, or one belonging to an inactive / deleted bank, contributes nothing. Names only: which bank's list a
 * name is on is not exposed. */
async function getAllApprovedEmployerNames() {
  const result = await query(`
    SELECT DISTINCT e."CompanyName"
    FROM "CompanyEntries" e
    JOIN "CompanyLists" l ON l."ListId" = e."ListId" AND l."IsDeleted" = FALSE
    JOIN "Banks" b ON b."BankId" = l."BankId" AND b."IsDeleted" = FALSE AND b."Active" = TRUE
    WHERE e."IsDeleted" = FALSE
    ORDER BY e."CompanyName"
  `);
  return result.rows.map((r) => r.CompanyName);
}

/** Case-insensitive exact match — used to resolve whether a name the applicant
 * typed or selected actually appears on a *specific* product's linked list. */
async function isCompanyOnList(listId, companyName) {
  const result = await query(
    `SELECT "EntryId" FROM "CompanyEntries"
     WHERE "ListId" = $1 AND "IsDeleted" = FALSE AND LOWER("CompanyName") = LOWER($2::text)
     LIMIT 1`,
    [listId, companyName]
  );
  return result.rows.length > 0;
}

/** Idempotent by design: if this bank already has a non-deleted list, returns its
 * existing ListId instead of creating a duplicate. This is what actually makes
 * "one approved-employer list per bank" a real invariant rather than just a
 * front-end convention — the dedicated "+ Add list" UI is gone, but this endpoint
 * is still called internally (bulk CSV import's auto-create-if-missing logic, and
 * the front-end's "create the list transparently on first company added" flow),
 * so it needs to be safe to call more than once for the same bank. */
async function createList(bankId, listName, createdBy) {
  const existing = await query(
    `SELECT "ListId" FROM "CompanyLists" WHERE "BankId" = $1 AND "IsDeleted" = FALSE ORDER BY "ListId" LIMIT 1`,
    [bankId]
  );
  if (existing.rows.length > 0) {
    return existing.rows[0].ListId;
  }
  const result = await query(
    `INSERT INTO "CompanyLists" ("BankId", "ListName", "CreatedBy")
     VALUES ($1, $2, $3)
     RETURNING "ListId"`,
    [bankId, listName, createdBy]
  );
  return result.rows[0].ListId;
}

async function addEntry(listId, companyName, sector, createdBy) {
  const result = await query(
    `INSERT INTO "CompanyEntries" ("ListId", "CompanyName", "Sector", "CreatedBy")
     VALUES ($1, $2, $3, $4)
     RETURNING "EntryId"`,
    [listId, companyName, sector || null, createdBy]
  );
  return result.rows[0].EntryId;
}

/** Bulk insert for the CSV/Excel upload feature — wrapped in a transaction so a
 * failure partway through a 1,000-row file doesn't leave a half-imported list.
 * Rows go in batches of 500 per INSERT (one round-trip each instead of one per row),
 * which keeps a large import well inside a serverless function's time limit. */
async function bulkAddEntries(listId, entries, createdBy) {
  const BATCH = 500;
  await withTransaction(async (client) => {
    for (let start = 0; start < entries.length; start += BATCH) {
      const batch = entries.slice(start, start + BATCH);
      await client.query(
        `INSERT INTO "CompanyEntries" ("ListId", "CompanyName", "Sector", "CreatedBy")
         SELECT $1::int, x.name, x.sector, $4::text
         FROM unnest($2::text[], $3::text[]) AS x(name, sector)`,
        [listId, batch.map((e) => e.name), batch.map((e) => e.sector || null), createdBy]
      );
    }
  });
  return entries.length;
}

/** Returns the entry's CompanyName before deleting it, for the same reason
 * updateEntry() below returns the prior name -- "Entry ID 5" is a far less
 * useful audit detail than the company's actual name. */
async function removeEntry(entryId) {
  const priorResult = await query(`SELECT "CompanyName" FROM "CompanyEntries" WHERE "EntryId" = $1`, [entryId]);
  const companyName = priorResult.rows[0]?.CompanyName ?? null;

  await query(
    `UPDATE "CompanyEntries" SET "IsDeleted" = TRUE, "UpdatedAt" = ${NOW} WHERE "EntryId" = $1`,
    [entryId]
  );
  return { companyName };
}

/** Updates an existing entry's name/sector in place — previously the only way to
 * change a company's details was to remove and re-add it (losing its EntryId). */
/** Returns the entry's prior CompanyName so the caller (companyListController's
 * updateEntry) can log a clear "OldName -> NewName" audit detail, rather than
 * just the new value with no indication of what actually changed -- the exact
 * gap that was reported (a name correction like "Dialog Axiata PLC" ->
 * "Dialog Axiata PLC1" produced no audit trail at all). */
async function updateEntry(entryId, name, sector, updatedBy) {
  const priorResult = await query(`SELECT "CompanyName" FROM "CompanyEntries" WHERE "EntryId" = $1`, [entryId]);
  const oldName = priorResult.rows[0]?.CompanyName ?? null;

  await query(
    `UPDATE "CompanyEntries"
     SET "CompanyName" = $2, "Sector" = $3, "UpdatedAt" = ${NOW}, "UpdatedBy" = $4
     WHERE "EntryId" = $1`,
    [entryId, name, sector || null, updatedBy]
  );
  return { oldName };
}

/** Returns the names of any non-deleted products still linked to this list, or an
 * empty array if none — LoanProducts.CompaniesListId references CompanyLists, so
 * deleting a still-referenced list would otherwise fail with an opaque FK
 * constraint error. Checking first lets the caller return a clear explanation
 * instead. */
async function findProductsUsingList(listId) {
  const result = await query(
    `SELECT "Name" FROM "LoanProducts" WHERE "CompaniesListId" = $1 AND "IsDeleted" = FALSE`,
    [listId]
  );
  return result.rows.map((r) => r.Name);
}

/** Soft-deletes a whole list and every entry on it. Call findProductsUsingList()
 * first and surface a clear error if it returns anything — this does NOT check
 * that itself, since the controller needs the product names to build a useful
 * error message before deciding whether to proceed. */
async function deleteList(listId) {
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE "CompanyEntries" SET "IsDeleted" = TRUE, "UpdatedAt" = ${NOW} WHERE "ListId" = $1`,
      [listId]
    );
    await client.query(
      `UPDATE "CompanyLists" SET "IsDeleted" = TRUE, "UpdatedAt" = ${NOW} WHERE "ListId" = $1`,
      [listId]
    );
  });
}

module.exports = {
  getListsByBank,
  getAllApprovedEmployerNames,
  isCompanyOnList,
  createList,
  addEntry,
  bulkAddEntries,
  removeEntry,
  updateEntry,
  findProductsUsingList,
  deleteList,
};
