/**
 * Localization Manager data layer (src/repositories/translationRepository.js).
 *
 * EntityTranslations holds the Sinhala / Tamil text for database-driven content (bank + product names, remarks,
 * sector / occupation / loan-category labels). English is NEVER stored there -- it stays in the source tables -- so a
 * missing row just means "use the English text", decided per field.
 *
 * Reading (public API paths):
 *   The whole table is small (a few hundred rows), so it is loaded ONCE into an in-memory Map and every lookup is a
 *   Map.get -- evaluating offers adds no SQL and no join. The cache is dropped instantly by every write made through
 *   this module, and expires on its own after CACHE_TTL_MS (5 minutes) so a second API instance, or a manual edit made
 *   directly in SQL, is picked up without a restart. A failed reload is NOT allowed to break the applicant flow: the
 *   previous copy keeps being served (or, on a cold start, English is served) and the next request retries.
 *
 * Writing (admin only): upsert / delete / import / purge, each in one transaction, each invalidating the cache.
 *
 * Remarks are keyed by a hash of their English TEXT (remarkKey), not by id -- the product editor deletes and
 * re-inserts every remark row on each save, so ids are not stable. See Create_entity_translations.sql.
 */
const crypto = require('crypto');
const { query, withTransaction, UTC_NOW } = require('../config/db');

const LANGS = ['si', 'ta'];
const CACHE_TTL_MS = Number(process.env.TRANSLATION_CACHE_TTL_MS) > 0 ? Number(process.env.TRANSLATION_CACHE_TTL_MS) : 5 * 60 * 1000;

/* ---------- hashing / keys ---------- */
const normText = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const sha1 = (s) => crypto.createHash('sha1').update(s, 'utf8').digest('hex');
/** Stable 16-hex fingerprint of an English string (whitespace-insensitive). Used as the remark key and as SourceHash. */
const textHash = (s) => sha1(normText(s)).slice(0, 16);
const remarkKey = (text) => textHash(text);

/* ---------- entity registry ----------
 * type          the name used by the admin API / UI
 * storage       the EntityType value written to the table (both remark kinds share 'remark')
 * fields        translatable fields; `required` ones decide whether an item counts as translated
 * loadSource    reads the CURRENT English rows: [{ key, context, english: { field: text } }]
 */
/** Fields that used to be translatable. Old CSV files / DB rows may still carry them: import skips them quietly and
 *  the clean-up removes the stored rows. */
const RETIRED_FIELDS = { bank: ['short_name'] };

const TYPES = {
  bank: {
    storage: 'bank', label: 'Banks',
    // Short names / acronyms (BOC, HNB, DFCC...) are never translated in Sri Lanka, and no endpoint consumes one -> not a field.
    fields: [{ name: 'name', label: 'Bank name', required: true, max: 200 }],
    async loadSource() {
      const r = await query(`SELECT "BankId", "Name", "ShortName" FROM "Banks" WHERE "IsDeleted" = FALSE ORDER BY "Name"`);
      return r.rows.map((b) => ({ key: String(b.BankId), context: '', english: { name: b.Name } }));
    },
  },
  product: {
    storage: 'product', label: 'Loan products',
    fields: [{ name: 'name', label: 'Product name', required: true, max: 200 }],
    async loadSource() {
      const r = await query(`
        SELECT p."ProductId", p."Name", b."Name" AS "BankName"
        FROM "LoanProducts" p JOIN "Banks" b ON b."BankId" = p."BankId"
        WHERE p."IsDeleted" = FALSE AND b."IsDeleted" = FALSE
        ORDER BY b."Name", p."Name"`);
      return r.rows.map((p) => ({ key: String(p.ProductId), context: p.BankName, english: { name: p.Name } }));
    },
  },
  sector: {
    storage: 'sector', label: 'Sectors',
    fields: [{ name: 'label', label: 'Sector name', required: true, max: 100 }],
    async loadSource() {
      const r = await query(`SELECT "Code", "Label" FROM "MasterSectors" WHERE "IsDeleted" = FALSE ORDER BY "SortOrder", "Label"`);
      return r.rows.map((x) => ({ key: x.Code, context: x.Code, english: { label: x.Label } }));
    },
  },
  occupation: {
    storage: 'occupation', label: 'Occupations',
    fields: [{ name: 'label', label: 'Occupation name', required: true, max: 100 }],
    async loadSource() {
      const r = await query(`SELECT "Code", "Label" FROM "MasterOccupations" WHERE "IsDeleted" = FALSE ORDER BY "SortOrder", "Label"`);
      return r.rows.map((x) => ({ key: x.Code, context: x.Code, english: { label: x.Label } }));
    },
  },
  loan_category: {
    storage: 'loan_category', label: 'Loan categories',
    // The card text on Step 1. `required` only bites when an English description exists (see statusFor), so a category with no
    // description is never reported as "missing a translation".
    fields: [
      { name: 'label', label: 'Category name', required: true, max: 100 },
      { name: 'description', label: 'Card description', required: true, max: 500 },
    ],
    async loadSource() {
      const r = await query(`SELECT "Code", "Label", "Description" FROM "MasterLoanCategories" ORDER BY "SortOrder", "Label"`);
      return r.rows.map((x) => ({ key: x.Code, context: x.Code, english: { label: x.Label, description: x.Description || '' } }));
    },
  },
  bank_remark: {
    storage: 'remark', label: 'Bank remarks',
    fields: [{ name: 'remark', label: 'Remark', required: true, max: 500 }],
    async loadSource() {
      const r = await query(`
        SELECT r."RemarkText", b."Name" AS "BankName"
        FROM "BankRemarks" r JOIN "Banks" b ON b."BankId" = r."BankId"
        WHERE b."IsDeleted" = FALSE
        ORDER BY b."Name", r."SortOrder"`);
      return collapseRemarks(r.rows, 'BankName');
    },
  },
  product_remark: {
    storage: 'remark', label: 'Product remarks',
    fields: [{ name: 'remark', label: 'Remark', required: true, max: 500 }],
    async loadSource() {
      const r = await query(`
        SELECT r."RemarkText", b."Name" || ' - ' || p."Name" AS "OwnerName"
        FROM "ProductRemarks" r
        JOIN "LoanProducts" p ON p."ProductId" = r."ProductId"
        JOIN "Banks" b ON b."BankId" = p."BankId"
        WHERE p."IsDeleted" = FALSE AND b."IsDeleted" = FALSE
        ORDER BY b."Name", p."Name", r."SortOrder"`);
      return collapseRemarks(r.rows, 'OwnerName');
    },
  },
};
const TYPE_NAMES = Object.keys(TYPES);

/** One item per distinct sentence; `context` says where it is used ("Seylan Bank, +2 more"). */
function collapseRemarks(rows, ownerCol) {
  const byKey = new Map();
  for (const row of rows) {
    const text = normText(row.RemarkText);
    if (!text) continue;
    const key = remarkKey(text);
    if (!byKey.has(key)) byKey.set(key, { key, owners: [], english: { remark: text } });
    const e = byKey.get(key);
    if (!e.owners.includes(row[ownerCol])) e.owners.push(row[ownerCol]);
  }
  return [...byKey.values()].map((e) => ({
    key: e.key,
    context: e.owners.length > 2 ? `${e.owners.slice(0, 2).join(', ')} +${e.owners.length - 2} more` : e.owners.join(', '),
    english: e.english,
  }));
}

/* ---------- in-memory cache of the whole table ---------- */
let cache = null;          // { map: Map, rows: Array, at: number }
let loading = null;        // in-flight load, shared by concurrent callers
const ck = (storage, key, field, lang) => `${storage}|${key}|${field}|${lang}`;

function invalidateCache() { cache = null; }

async function loadAllFromDb() {
  const r = await query(`SELECT "EntityType", "EntityKey", "FieldName", "LangCode", "Translation", "SourceHash" FROM "EntityTranslations"`);
  const rows = r.rows.map((x) => ({
    storage: x.EntityType, key: x.EntityKey, field: x.FieldName, lang: x.LangCode,
    text: x.Translation, sourceHash: x.SourceHash ? String(x.SourceHash).trim() : null,
  }));
  const map = new Map(rows.map((x) => [ck(x.storage, x.key, x.field, x.lang), x]));
  return { map, rows, at: Date.now() };
}

/** Resolves to the cache, reloading when it is missing or older than the TTL. Never rejects. */
async function ensureLoaded() {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache;
  if (!loading) {
    loading = loadAllFromDb()
      .then((fresh) => { cache = fresh; return fresh; })
      .catch((err) => {
        // Translations are decoration: if the table is missing (script not run yet) or the DB hiccups, keep serving the
        // last good copy -- or English -- instead of failing the applicant's request. Not cached, so the next call retries.
        console.error('[translations] could not load EntityTranslations (serving', cache ? 'the previous copy' : 'English', '):', err.message);
        return cache || { map: new Map(), rows: [], at: 0 };
      })
      .finally(() => { loading = null; });
  }
  return loading;
}

/** Look-up function for ONE language: lookup(type, key, field) -> translated text, or undefined to fall back to English.
 *  `type` is the UI type name or the storage type (bank_remark and product_remark both resolve to 'remark'). */
async function getLookup(lang) {
  if (!LANGS.includes(lang)) return () => undefined;
  const { map } = await ensureLoaded();
  return (type, key, field) => {
    const storage = TYPES[type] ? TYPES[type].storage : type;
    const hit = map.get(ck(storage, String(key), field, lang));
    return hit ? hit.text : undefined;
  };
}

/** Same, but for the remark sentences specifically (keyed by their text). */
function remarkLookupFrom(lookup) {
  return (text) => lookup('remark', remarkKey(text), 'remark');
}

/* ---------- admin reads ---------- */
function validType(type) {
  if (!TYPES[type]) {
    const e = new Error(`Unknown translation type "${type}". Use one of: ${TYPE_NAMES.join(', ')}.`);
    e.statusCode = 400;
    throw e;
  }
  return TYPES[type];
}

/** Status of one language for one item: 'done' | 'stale' | 'missing'. */
function statusFor(def, item, byField) {
  let stale = false;
  for (const f of def.fields) {
    const english = item.english[f.name];
    const t = byField[f.name];
    if (f.required && english && !t) return 'missing';
    if (t && t.sourceHash && english && t.sourceHash !== textHash(english)) stale = true;
  }
  return stale ? 'stale' : 'done';
}

/** Every item of one type with its English text, both languages' translations and a status per language. */
async function listItems(type, preloaded) {
  const def = validType(type);
  const [source, loaded] = await Promise.all([def.loadSource(), preloaded || loadAllFromDb()]);
  cache = loaded; // the admin screen has just paid for a fresh read, so share it with the public path
  return source.map((item) => {
    const translations = {};
    const status = {};
    for (const lang of LANGS) {
      const byField = {};
      for (const f of def.fields) {
        const t = loaded.map.get(ck(def.storage, item.key, f.name, lang));
        if (t) byField[f.name] = { text: t.text, stale: !!(t.sourceHash && item.english[f.name] && t.sourceHash !== textHash(item.english[f.name])) , sourceHash: t.sourceHash };
      }
      translations[lang] = Object.fromEntries(Object.entries(byField).map(([k, v]) => [k, { text: v.text, stale: v.stale }]));
      status[lang] = statusFor(def, item, byField);
    }
    return { type, key: item.key, context: item.context, english: item.english, translations, status };
  });
}

/** Counts for the chips on the Translations tab. */
async function summary() {
  const out = {};
  const loaded = await loadAllFromDb();      // one read of the table for all seven chips
  for (const type of TYPE_NAMES) {
    const items = await listItems(type, loaded);
    const row = { label: TYPES[type].label, total: items.length };
    for (const lang of LANGS) {
      row[lang] = { done: 0, stale: 0, missing: 0 };
      items.forEach((i) => { row[lang][i.status[lang]]++; });
    }
    out[type] = row;
  }
  return out;
}

/* ---------- admin writes ---------- */
async function withTx(fn) {
  const result = await withTransaction(fn);
  invalidateCache();
  return result;
}

async function upsertRow(tx, storage, key, field, lang, text, sourceHash, by) {
  // INSERT ... ON CONFLICT on UQ_EntityTranslations replaces SQL Server's MERGE ... WITH (HOLDLOCK): it is atomic,
  // so two admins saving the same cell at once can never create a duplicate row.
  await tx.query(`
      INSERT INTO "EntityTranslations" ("EntityType", "EntityKey", "FieldName", "LangCode", "Translation", "SourceHash", "UpdatedBy")
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT ON CONSTRAINT "UQ_EntityTranslations" DO UPDATE
        SET "Translation" = EXCLUDED."Translation", "SourceHash" = EXCLUDED."SourceHash",
            "UpdatedAt" = ${UTC_NOW}, "UpdatedBy" = EXCLUDED."UpdatedBy"
    `, [storage, key, field, lang, text, sourceHash, by || null]);
}
async function deleteRow(tx, storage, key, field, lang) {
  await tx.query(`DELETE FROM "EntityTranslations" WHERE "EntityType" = $1 AND "EntityKey" = $2 AND "FieldName" = $3 AND "LangCode" = $4`, [storage, key, field, lang]);
}

/**
 * Saves translations for ONE item. `values` = { si: { name: 'text' | '' }, ta: { ... } }.
 * A non-empty string saves (and stamps SourceHash from the item's CURRENT English); an empty string removes that
 * translation; a field that is not mentioned is left alone. Returns { saved, removed } or null when the item does not
 * exist (so the controller can answer 404 instead of silently creating an orphan).
 */
async function saveItem(type, key, values, by) {
  const def = validType(type);
  const item = (await def.loadSource()).find((i) => i.key === String(key));
  if (!item) return null;
  const changes = [];
  for (const lang of Object.keys(values || {})) {
    if (!LANGS.includes(lang)) { const e = new Error(`Unsupported language "${lang}". Use si or ta.`); e.statusCode = 400; throw e; }
    for (const [field, raw] of Object.entries(values[lang] || {})) {
      const f = def.fields.find((x) => x.name === field);
      if (!f) { const e = new Error(`"${field}" is not a translatable field of ${type}. Use: ${def.fields.map((x) => x.name).join(', ')}.`); e.statusCode = 400; throw e; }
      if (raw != null && typeof raw !== 'string') { const e = new Error(`Translation for ${field} (${lang}) must be text.`); e.statusCode = 400; throw e; }
      const text = normText(raw);
      if (text.length > f.max) { const e = new Error(`${f.label} (${lang}) is too long: ${text.length} characters, the limit is ${f.max}.`); e.statusCode = 400; throw e; }
      changes.push({ lang, field, text });
    }
  }
  let saved = 0, removed = 0;
  await withTx(async (tx) => {
    for (const c of changes) {
      if (c.text === '') { await deleteRow(tx, def.storage, item.key, c.field, c.lang); removed++; }
      else { await upsertRow(tx, def.storage, item.key, c.field, c.lang, c.text, textHash(item.english[c.field] || ''), by); saved++; }
    }
  });
  return { saved, removed };
}

/**
 * Bulk import (already parsed from CSV): rows = [{ type, key, field, si, ta }]. Blank cells mean "leave as is" (never a
 * delete -- an accidental empty column must not wipe translations). Unknown types / keys / fields are reported, not
 * guessed at. With dryRun nothing is written. Everything is applied in one transaction: all or nothing.
 */
async function importRows(rows, by, { dryRun = false } = {}) {
  const sources = new Map();   // type -> Map(key -> item)
  const errors = [];
  const work = [];
  let unchanged = 0, retired = 0;
  const current = await loadAllFromDb();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const line = row.line || i + 2;
    const type = String(row.type || '').trim();
    const key = String(row.key || '').trim();
    const field = String(row.field || '').trim();
    if (!type && !key && !field && !row.si && !row.ta) continue;
    const def = TYPES[type];
    if (!def) { errors.push({ line, error: `Unknown type "${type}"` }); continue; }
    if ((RETIRED_FIELDS[type] || []).includes(field)) { retired++; continue; }
    const f = def.fields.find((x) => x.name === field);
    if (!f) { errors.push({ line, error: `"${field}" is not a translatable field of ${type}` }); continue; }
    if (!sources.has(type)) sources.set(type, new Map((await def.loadSource()).map((it) => [it.key, it])));
    const item = sources.get(type).get(key);
    if (!item) { errors.push({ line, error: `${type} "${key}" does not exist (deleted, or the text changed)` }); continue; }
    for (const lang of LANGS) {
      const text = normText(row[lang]);
      if (!text) continue;
      if (text.length > f.max) { errors.push({ line, error: `${f.label} (${lang}) is too long: ${text.length} > ${f.max}` }); continue; }
      const existing = current.map.get(ck(def.storage, key, field, lang));
      if (existing && existing.text === text) { unchanged++; continue; }
      work.push({ storage: def.storage, key, field, lang, text, hash: textHash(item.english[field] || '') });
    }
  }
  if (!dryRun && work.length && errors.length === 0) {
    await withTx(async (tx) => { for (const w of work) await upsertRow(tx, w.storage, w.key, w.field, w.lang, w.text, w.hash, by); });
  }
  return { imported: dryRun || errors.length ? 0 : work.length, wouldImport: work.length, unchanged, skippedRetired: retired, errors, dryRun: !!dryRun, applied: !dryRun && errors.length === 0 };
}

/**
 * Removes translation rows whose entity no longer exists (a deleted bank / product / sector / occupation, or a remark
 * whose English text was edited). `types` limits the sweep (the delete hooks pass just their own type; the admin
 * "clean up" button passes none = everything). Returns how many rows went.
 */
async function purgeOrphans(types) {
  let wanted = (types && types.length ? types : TYPE_NAMES).filter((t) => TYPES[t]);
  // Both remark kinds share one stored type, so a remark is only an orphan if NEITHER kind still uses that sentence.
  if (wanted.includes('bank_remark') || wanted.includes('product_remark')) wanted = [...new Set([...wanted, 'bank_remark', 'product_remark'])];
  const storages = [...new Set(wanted.map((t) => TYPES[t].storage))];
  const live = new Map();   // storage -> Set(keys)
  for (const type of wanted) {
    const keys = (await TYPES[type].loadSource()).map((i) => i.key);
    const s = live.get(TYPES[type].storage) || new Set();
    keys.forEach((k) => s.add(k));
    live.set(TYPES[type].storage, s);
  }
  const all = await loadAllFromDb();
  const orphans = all.rows.filter((r) => storages.includes(r.storage) && !(live.get(r.storage) || new Set()).has(r.key));
  // Rows for a field that is no longer translatable (e.g. bank short names) are unused too, whatever their key.
  const knownFields = new Map();   // storage -> Set(field names that still exist)
  for (const t of TYPE_NAMES) { const s = knownFields.get(TYPES[t].storage) || new Set(); TYPES[t].fields.forEach((f) => s.add(f.name)); knownFields.set(TYPES[t].storage, s); }
  const orphanSet = new Set(orphans);
  const staleFields = all.rows.filter((r) => storages.includes(r.storage) && !orphanSet.has(r) && !(knownFields.get(r.storage) || new Set()).has(r.field));
  if (!orphans.length && !staleFields.length) return 0;
  await withTx(async (tx) => {
    for (const o of orphans) {
      await tx.query(`DELETE FROM "EntityTranslations" WHERE "EntityType" = $1 AND "EntityKey" = $2`, [o.storage, o.key]);
    }
    for (const r of staleFields) await deleteRow(tx, r.storage, r.key, r.field, r.lang);
  });
  return orphans.length + staleFields.length;
}

/** Fire-and-forget version for the delete hooks: a failed clean-up must never fail the admin's delete. */
function purgeOrphansQuietly(types) {
  return purgeOrphans(types).catch((err) => { console.error('[translations] orphan clean-up failed (the delete itself succeeded):', err.message); return 0; });
}

module.exports = {
  LANGS, TYPES, TYPE_NAMES, CACHE_TTL_MS,
  textHash, remarkKey, normText,
  getLookup, remarkLookupFrom, ensureLoaded, invalidateCache,
  listItems, summary, saveItem, importRows, purgeOrphans, purgeOrphansQuietly,
};
