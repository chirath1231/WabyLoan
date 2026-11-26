/**
 * Localization Manager endpoints (src/controllers/translationController.js). Admin only (see translations.routes.js).
 * All the work -- cache, transactions, validation of types / fields / lengths -- is in translationRepository.
 */
const repo = require('../repositories/translationRepository');
const auditRepository = require('../repositories/auditRepository');
const { ApiError } = require('../middleware/errorHandler');

const MAX_CSV_CHARS = 2 * 1024 * 1024;
const MAX_CSV_ROWS = 5000;

/** Repository errors that carry a statusCode are client mistakes (400); turn them into ApiErrors. */
function asApiError(err) {
  return err && err.statusCode && !(err instanceof ApiError) ? new ApiError(err.statusCode, err.message) : err;
}

/* ---------------------------------- CSV ---------------------------------- */
const FORMULA_START = /^[=+\-@\t\r]/;
/** One cell. Quoted when it holds a comma, quote or line break. A cell that a spreadsheet would run as a formula gets a
 *  leading apostrophe (import removes it again), so a hostile bank name cannot execute when an admin opens the export. */
function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (FORMULA_START.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(rows) {
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';   // BOM so Excel opens Sinhala/Tamil as UTF-8
}
/** RFC-4180 style parser: quoted fields, "" escapes, CRLF or LF, BOM, comma or semicolon (picked from the header). */
function parseCsv(text) {
  let s = String(text || '').replace(/^﻿/, '');
  const firstLine = s.split(/\r?\n/, 1)[0] || '';
  const delim = !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
  const rows = [];
  let row = [], cell = '', inQ = false, line = 1, rowLine = 1;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); if (row.some((c) => c !== '')) rows.push({ cells: row, line: rowLine }); row = []; rowLine = line + 1; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
      else { if (c === '\n') line++; cell += c; }
    } else if (c === '"' && cell === '') inQ = true;
    else if (c === delim) endCell();
    else if (c === '\r') { /* handled with \n */ }
    else if (c === '\n') { endRow(); line++; rowLine = line; }
    else cell += c;
  }
  if (inQ) throw new ApiError(400, 'The CSV has an opening quote that is never closed.');
  if (cell !== '' || row.length) endRow();
  return rows;
}
const unformula = (v) => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v);

/* -------------------------------- handlers -------------------------------- */
async function summary(req, res, next) {
  try {
    res.json({ langs: repo.LANGS, types: await repo.summary() });
  } catch (err) { next(asApiError(err)); }
}

/** GET /translations?type=bank[&status=missing|stale|done|all][&lang=si|ta|any][&q=text] */
async function list(req, res, next) {
  try {
    const type = String(req.query.type || '');
    if (!type) return next(new ApiError(400, `type is required. Use one of: ${repo.TYPE_NAMES.join(', ')}.`));
    const def = repo.TYPES[type];
    if (!def) return next(new ApiError(400, `Unknown type "${type}". Use one of: ${repo.TYPE_NAMES.join(', ')}.`));
    const status = String(req.query.status || 'all');
    const lang = String(req.query.lang || 'any');
    if (!['all', 'missing', 'stale', 'done'].includes(status)) return next(new ApiError(400, 'status must be all, missing, stale or done.'));
    if (!['any', ...repo.LANGS].includes(lang)) return next(new ApiError(400, 'lang must be any, si or ta.'));
    const q = String(req.query.q || '').trim().toLowerCase();
    let items = await repo.listItems(type);
    if (status !== 'all') {
      items = items.filter((i) => (lang === 'any' ? repo.LANGS : [lang]).some((l) => i.status[l] === status));
    }
    if (q) {
      items = items.filter((i) => [i.context, ...Object.values(i.english), ...repo.LANGS.flatMap((l) => Object.values(i.translations[l]).map((t) => t.text))]
        .some((v) => String(v || '').toLowerCase().includes(q)));
    }
    res.json({ type, label: def.label, fields: def.fields, items });
  } catch (err) { next(asApiError(err)); }
}

/** PUT /translations/:type/:key   body { si: { name: '...' }, ta: { name: '' } }   ('' removes that translation) */
async function save(req, res, next) {
  try {
    const { type, key } = req.params;
    const body = req.body || {};
    if (!Object.keys(body).length) {
      return next(new ApiError(400, 'Send { "si": { "<field>": "text" }, "ta": { ... } }.'));
    }
    const values = {};
    for (const k of Object.keys(body)) values[k] = body[k];
    const result = await repo.saveItem(type, key, values, req.user && req.user.username);
    if (!result) return next(new ApiError(404, `No ${type} "${key}" exists (it may have been deleted or, for remarks, its English text changed).`));
    auditRepository.logAuditEntry(req.user.userId, 'Edited translations', `${type} "${key}": ${result.saved} saved, ${result.removed} removed (${Object.keys(values).join('/')})`);
    // Send back the refreshed item so the editor can show the new status without another round trip.
    const fresh = (await repo.listItems(type)).find((i) => i.key === String(key));
    res.json({ success: true, ...result, item: fresh || null });
  } catch (err) { next(asApiError(err)); }
}

/** GET /translations/export?type=bank[&missing=si|ta|any][&format=csv]  -> { filename, rowCount, csv }, or the CSV file itself. */
async function exportCsv(req, res, next) {
  try {
    const type = String(req.query.type || '');
    const types = type && type !== 'all' ? [type] : repo.TYPE_NAMES;
    const missing = String(req.query.missing || '');
    if (missing && !['any', ...repo.LANGS].includes(missing)) return next(new ApiError(400, 'missing must be si, ta or any.'));
    const out = [['type', 'key', 'field', 'context', 'english', 'si', 'ta']];
    for (const t of types) {
      if (!repo.TYPES[t]) return next(new ApiError(400, `Unknown type "${t}". Use one of: ${repo.TYPE_NAMES.join(', ')}, or all.`));
      for (const item of await repo.listItems(t)) {
        if (missing && !(missing === 'any' ? repo.LANGS : [missing]).some((l) => item.status[l] !== 'done')) continue;
        for (const f of repo.TYPES[t].fields) {
          if (!item.english[f.name]) continue;
          out.push([t, item.key, f.name, item.context, item.english[f.name],
            (item.translations.si[f.name] || {}).text || '', (item.translations.ta[f.name] || {}).text || '']);
        }
      }
    }
    const csv = toCsv(out);
    const filename = `waby-translations-${types.length === 1 ? types[0] : 'all'}-${new Date().toISOString().slice(0, 10)}.csv`;
    if (req.query.format === 'csv') {
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(csv);
    }
    res.json({ filename, rowCount: out.length - 1, csv });
  } catch (err) { next(asApiError(err)); }
}

/** POST /translations/import   body { csv: '<file text>', dryRun?: true } */
async function importCsv(req, res, next) {
  try {
    const text = req.body && req.body.csv;
    if (typeof text !== 'string' || !text.trim()) return next(new ApiError(400, 'Send the file contents as { "csv": "..." }.'));
    if (text.length > MAX_CSV_CHARS) return next(new ApiError(413, 'That file is too large (limit 2 MB). Split it by type.'));
    const parsed = parseCsv(text);
    if (parsed.length < 2) return next(new ApiError(400, 'The CSV has no data rows.'));
    if (parsed.length - 1 > MAX_CSV_ROWS) return next(new ApiError(413, `Too many rows (limit ${MAX_CSV_ROWS}). Split the file.`));
    const header = parsed[0].cells.map((h) => h.trim().toLowerCase());
    const col = (n) => header.indexOf(n);
    const missingCols = ['type', 'key', 'field'].filter((n) => col(n) < 0);
    if (missingCols.length || (col('si') < 0 && col('ta') < 0)) {
      return next(new ApiError(400, `The header row must contain type, key, field and at least one of si, ta (found: ${header.join(', ') || 'nothing'}).`));
    }
    const rows = parsed.slice(1).map((r) => ({
      line: r.line,
      type: unformula((r.cells[col('type')] || '').trim()),
      key: unformula((r.cells[col('key')] || '').trim()),
      field: unformula((r.cells[col('field')] || '').trim()),
      si: col('si') >= 0 ? unformula(r.cells[col('si')] || '') : '',
      ta: col('ta') >= 0 ? unformula(r.cells[col('ta')] || '') : '',
    }));
    const dryRun = req.body.dryRun === true || req.body.dryRun === 'true';
    const result = await repo.importRows(rows, req.user && req.user.username, { dryRun });
    if (!dryRun && result.applied) auditRepository.logAuditEntry(req.user.userId, 'Imported translations', `${result.imported} translation(s) imported from CSV (${result.unchanged} unchanged)`);
    res.status(result.errors.length ? 422 : 200).json(result);
  } catch (err) { next(asApiError(err)); }
}

/** POST /translations/cleanup -- removes translations whose bank / product / sector / occupation / remark no longer exists. */
async function cleanup(req, res, next) {
  try {
    const removed = await repo.purgeOrphans();
    if (removed) auditRepository.logAuditEntry(req.user.userId, 'Cleaned up translations', `${removed} unused translation(s) removed`);
    res.json({ removed });
  } catch (err) { next(asApiError(err)); }
}

module.exports = { summary, list, save, exportCsv, importCsv, cleanup, parseCsv, toCsv };
