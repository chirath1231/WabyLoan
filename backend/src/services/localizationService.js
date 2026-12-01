/**
 * Read-path localization (src/services/localizationService.js).
 *
 * The eligibility engine and every repository keep working in English, exactly as before. This layer sits AT THE EDGE:
 * a controller asks "what language does this request want?", and if it is Sinhala or Tamil the response gets ADDITIVE
 * fields next to the English ones -- the English fields are never changed or removed:
 *
 *   evaluate rows   bankName / productName / remarks        -> bankNameLocal / productNameLocal / remarksLocal
 *   bank rows       Name / remarks                          -> NameLocal / remarksLocal
 *   product rows    Name / remarks                          -> NameLocal / remarksLocal
 *   master data     Label (sectors, occupations, categories)-> LabelLocal
 *
 * Each *Local value falls back to the English text FIELD BY FIELD, so a bank with a Sinhala name but an untranslated
 * remark returns the Sinhala name next to the English remark. `localeStatus` says which fields really were translated
 * ({ lang, name: true, remarks: [true, false] }) so a UI can mark partial ones if it wants to.
 *
 * English requests (no ?lang=, ?lang=en, or an English Accept-Language) get NO extra fields at all -- the response is
 * byte-for-byte what it was before this feature existed. Anything that goes wrong here is swallowed and the untouched
 * English body is returned: translations must never be able to break an applicant's request.
 */
const translationRepository = require('../repositories/translationRepository');

const SUPPORTED = ['en', 'si', 'ta'];

/** ?lang= wins (si, ta, en; "si-LK" and "SI" are fine). Otherwise the best-ranked supported tag of Accept-Language.
 *  Otherwise 'en'. Unknown values are ignored, never an error. */
function resolveLang(req) {
  const primary = (tag) => String(tag || '').trim().toLowerCase().split(/[-_;]/)[0];
  const q = req && req.query && req.query.lang;
  const fromQuery = primary(Array.isArray(q) ? q[0] : q);
  if (SUPPORTED.includes(fromQuery)) return fromQuery;
  if (req && req.res && typeof req.res.vary === 'function') req.res.vary('Accept-Language');   // the answer now depends on that header
  const header = (req && req.headers && req.headers['accept-language']) || '';
  const ranked = String(header).split(',').map((part, i) => {
    const [tag, ...params] = part.trim().split(';');
    const qParam = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    const weight = qParam ? Number(qParam.slice(2)) : 1;
    return { lang: primary(tag), weight: Number.isFinite(weight) ? weight : 0, i };
  }).filter((x) => SUPPORTED.includes(x.lang) && x.weight > 0).sort((a, b) => b.weight - a.weight || a.i - b.i);
  return ranked.length ? ranked[0].lang : 'en';
}

/** Returns a context for si / ta, or null for English (= leave the response alone). Never throws. */
async function contextFor(req) {
  try {
    const lang = resolveLang(req);
    if (lang === 'en') return null;
    const lookup = await translationRepository.getLookup(lang);
    return { lang, lookup, remark: translationRepository.remarkLookupFrom(lookup) };
  } catch (err) {
    console.error('[localization] falling back to English:', err.message);
    return null;
  }
}

const has = (v) => v !== undefined && v !== null && v !== '';

function localizeRemarks(remarks, ctx) {
  if (!Array.isArray(remarks)) return null;
  const local = [];
  const flags = [];
  for (const text of remarks) {
    const t = typeof text === 'string' ? ctx.remark(text) : undefined;
    local.push(has(t) ? t : text);
    flags.push(has(t));
  }
  return { local, flags };
}

/** Bank row from GET /banks or GET /banks/:id. */
function localizeBank(row, ctx) {
  if (!ctx || !row || typeof row !== 'object') return row;
  try {
    const key = row.BankId;
    const name = has(key) ? ctx.lookup('bank', key, 'name') : undefined;
    const out = { ...row, NameLocal: has(name) ? name : row.Name };   // short names / acronyms (BOC, HNB...) are not translated
    const status = { lang: ctx.lang, name: has(name) };
    const rem = localizeRemarks(row.remarks, ctx);
    if (rem) { out.remarksLocal = rem.local; status.remarks = rem.flags; }
    out.localeStatus = status;
    return out;
  } catch (err) { return row; }
}

/** Product row from GET /banks/:id/products or GET .../products/:id. */
function localizeProduct(row, ctx) {
  if (!ctx || !row || typeof row !== 'object') return row;
  try {
    const name = has(row.ProductId) ? ctx.lookup('product', row.ProductId, 'name') : undefined;
    const out = { ...row, NameLocal: has(name) ? name : row.Name };
    const status = { lang: ctx.lang, name: has(name) };
    const rem = localizeRemarks(row.remarks, ctx);
    if (rem) { out.remarksLocal = rem.local; status.remarks = rem.flags; }
    out.localeStatus = status;
    return out;
  } catch (err) { return row; }
}

/** Rows with a Code + Label (sectors, occupations, loan categories). */
function localizeLabelRows(rows, type, ctx) {
  if (!ctx || !Array.isArray(rows)) return rows;
  return rows.map((r) => {
    try {
      const t = has(r.Code) ? ctx.lookup(type, r.Code, 'label') : undefined;
      const out = { ...r, LabelLocal: has(t) ? t : r.Label };
      // Loan categories also carry a card description (Step 1): same fallback rule, English when there is no translation.
      if (type === 'loan_category' && has(r.Description)) {
        const d = ctx.lookup(type, r.Code, 'description');
        out.DescriptionLocal = has(d) ? d : r.Description;
      }
      return out;
    } catch (err) { return r; }
  });
}

/** One offer / non-offer row of the evaluate response. */
function localizeEvalRow(row, ctx) {
  if (!row || typeof row !== 'object') return row;
  try {
    const bn = has(row.bankId) ? ctx.lookup('bank', row.bankId, 'name') : undefined;
    const pn = has(row.productId) ? ctx.lookup('product', row.productId, 'name') : undefined;
    const out = { ...row };
    if ('bankName' in row) out.bankNameLocal = has(bn) ? bn : row.bankName;
    if ('productName' in row) out.productNameLocal = has(pn) ? pn : row.productName;
    const status = { lang: ctx.lang, bankName: has(bn), productName: has(pn) };
    const rem = localizeRemarks(row.remarks, ctx);
    if (rem) { out.remarksLocal = rem.local; status.remarks = rem.flags; }
    out.localeStatus = status;
    return out;
  } catch (err) { return row; }
}

/** The whole { eligible, ineligible } body of POST /eligibility/evaluate. */
function localizeEvaluation(body, ctx) {
  if (!ctx || !body || typeof body !== 'object') return body;
  try {
    const out = { ...body };
    if (Array.isArray(body.eligible)) out.eligible = body.eligible.map((r) => localizeEvalRow(r, ctx));
    if (Array.isArray(body.ineligible)) out.ineligible = body.ineligible.map((r) => localizeEvalRow(r, ctx));
    return out;
  } catch (err) { return body; }
}

module.exports = { SUPPORTED, resolveLang, contextFor, localizeBank, localizeProduct, localizeLabelRows, localizeEvaluation };
