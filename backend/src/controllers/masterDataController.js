const masterDataRepository = require('../repositories/masterDataRepository');
const productRepository = require('../repositories/productRepository');
const featureFlags = require('../services/featureFlags');
const auditRepository = require('../repositories/auditRepository');
const { ApiError } = require('../middleware/errorHandler');
const localization = require('../services/localizationService');
const translationRepository = require('../repositories/translationRepository');
const { isStaff } = require('../middleware/auth');
const { publicSettings } = require('../services/publicProjection');

/** 077 123 4567 / 0771234567 / 94771234567 / +94771234567 -> +94771234567; anything else -> null (same rule as unlockService.normalizePhone). */
function normalizeSriLankanNumber(raw) {
  let s = String(raw || '').trim().replace(/[\s\-().]/g, '');
  s = s.startsWith('+') ? '+' + s.slice(1).replace(/\D/g, '') : s.replace(/\D/g, '');
  if (/^\+94\d{9}$/.test(s)) return s;
  if (/^94\d{9}$/.test(s)) return '+' + s;
  if (/^0\d{9}$/.test(s)) return '+94' + s.slice(1);
  return null;
}

async function getAllMasterData(req, res, next) {
  try {
    const [sectors, occupations, loanCategories, interestRateTypes, currencies, productStatuses, collateralTypes, insuranceTypes, guarantorTerms, sectorOccupationIncomePolicies] =
      await Promise.all([
        masterDataRepository.getSectors(),
        masterDataRepository.getOccupations(),
        masterDataRepository.getLoanCategories(),
        masterDataRepository.getInterestRateTypes(),
        masterDataRepository.getCurrencies(),
        masterDataRepository.getProductStatuses(),
        masterDataRepository.getCollateralTypes(),
        masterDataRepository.getInsuranceTypes(),
        masterDataRepository.getGuarantorTerms(),
        masterDataRepository.getSectorOccupationIncomePolicies(),
      ]);
    // ?lang=si|ta adds LabelLocal to sectors / occupations / loanCategories (English Label untouched; English requests unchanged).
    const ctx = await localization.contextFor(req);
    res.json({ sectors: localization.localizeLabelRows(sectors, 'sector', ctx), occupations: localization.localizeLabelRows(occupations, 'occupation', ctx), loanCategories: localization.localizeLabelRows(loanCategories, 'loan_category', ctx), interestRateTypes, currencies, productStatuses, collateralTypes, insuranceTypes, guarantorTerms, sectorOccupationIncomePolicies });
  } catch (err) {
    next(err);
  }
}

/** Anonymous: only the three consumer-facing values (retirement age, pension max age, rounding step). Signed-in admin/editor:
 *  every setting plus "_meta" (who changed it, when), which the Settings screens display. */
async function getSystemSettings(req, res, next) {
  try {
    const all = await masterDataRepository.getSystemSettings();
    res.json(isStaff(req) ? all : publicSettings(all));
  } catch (err) {
    next(err);
  }
}

/** Only known SystemSettings keys are ever written -- see the allow-list note in
 * updateSystemSettings() itself for why arbitrary client-supplied keys aren't
 * accepted here. */
async function updateSystemSettings(req, res, next) {
  try {
    // changes is only the subset of req.body that genuinely differed from the
    // stored value -- see updateSystemSettings()'s own comment in
    // masterDataRepository.js. Logging from req.body directly (every
    // submitted key, regardless of whether its value actually moved) was
    // exactly the over-logging bug: a single real edit on the Settings page
    // submits every field on the form, so five keys in means five audit rows
    // out even when four of them are the same value sent back unchanged.
    // CurrentAWPLR was retired: benchmark rates live in MasterBenchmarkRates (PUT /master-data/benchmark-rates) and the
    // engine never read this row. A stale browser tab may still resend it; drop it so it cannot break saving the
    // other settings (it could not be written anyway -- the row no longer exists).
    const body = { ...req.body };
    if ('CurrentAWPLR' in body) {
      console.warn('[settings] ignoring retired setting CurrentAWPLR; use PUT /master-data/benchmark-rates');
      delete body.CurrentAWPLR;
    }
    // The Business / Education switches moved onto the categories themselves (MasterLoanCategories.IsEnabled, edited in
    // Admin Console > Loan Categories) and their rows were deleted. A stale browser tab may still send them: drop them.
    for (const retired of ['FeatureFlag_BusinessLoanEnabled', 'FeatureFlag_EducationLoanEnabled']) {
      if (retired in body) { console.warn(`[settings] ignoring retired setting ${retired}; use Admin Console > Loan Categories`); delete body[retired]; }
    }
    // Assistant settings are validated here because the repository stores whatever string it is given.
    if ('OfficialWhatsAppNumber' in body) {
      const raw = String(body.OfficialWhatsAppNumber == null ? '' : body.OfficialWhatsAppNumber).trim();
      if (raw === '') body.OfficialWhatsAppNumber = '';
      else {
        const normalised = /^[+\d\s\-().]+$/.test(raw) ? normalizeSriLankanNumber(raw) : null;   // digits and + - ( ) . only: a pasted link is not a number
        if (!normalised) throw new ApiError(400, 'The WhatsApp number must be a Sri Lankan number, for example 0771234567 or +94771234567.');
        body.OfficialWhatsAppNumber = normalised;
      }
    }
    if ('ChatDailyCap' in body) {
      const n = Number(body.ChatDailyCap);
      if (!Number.isInteger(n) || n < 0 || n > 100000) throw new ApiError(400, 'ChatDailyCap must be a whole number from 0 to 100000 (0 = server default).');
      body.ChatDailyCap = n;
    }
    if ('FeatureFlag_ChatAssistantEnabled' in body && typeof body.FeatureFlag_ChatAssistantEnabled !== 'boolean') {
      body.FeatureFlag_ChatAssistantEnabled = body.FeatureFlag_ChatAssistantEnabled === 1 || body.FeatureFlag_ChatAssistantEnabled === '1' || body.FeatureFlag_ChatAssistantEnabled === 'true';
    }
    if (Object.keys(body).length === 0) return res.json(await masterDataRepository.getSystemSettings());
    const changes = await masterDataRepository.updateSystemSettings(body, req.user.username);
    featureFlags.invalidateFeatureFlagCache(); // a flag toggle must take effect immediately on this server, not after the cache expires
    if (changes.length > 0) {
      const changeSummary = changes.map(c => `${c.key}: ${c.oldValue} → ${c.newValue}`).join(', ');
      auditRepository.logAuditEntry(req.user.userId, 'Changed settings', changeSummary);
    }
    res.json(await masterDataRepository.getSystemSettings());
  } catch (err) {
    next(err);
  }
}

/** Admin-management list -- active AND inactive sectors, unlike the active-only
 * list bundled into getAllMasterData() above, mirroring listOccupations(). */
async function listSectors(req, res, next) {
  try {
    res.json(await masterDataRepository.getAllSectorsForAdmin());
  } catch (err) {
    next(err);
  }
}

async function createSector(req, res, next) {
  try {
    const { sectorId, code } = await masterDataRepository.createSector(req.body, req.user.username);
    // req.body.label is this app's established field name for a sector's
    // display name elsewhere (see the frontend's own sector-editor code);
    // falling back to the generated code if it's ever absent keeps this audit
    // detail meaningful rather than blank even in that edge case.
    auditRepository.logAuditEntry(req.user.userId, 'Added sector', req.body.label || code);
    res.status(201).json({ sectorId, code });
  } catch (err) {
    next(err);
  }
}

async function updateSector(req, res, next) {
  try {
    const sectorId = Number(req.params.id);
    await masterDataRepository.updateSector(sectorId, req.body, req.user.username);
    auditRepository.logAuditEntry(req.user.userId, 'Edited sector', `${req.body.label || ('ID ' + sectorId)}`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** Blocks deletion while any active product is still restricted to this
 * sector -- mirrors deleteOccupation()'s reasoning exactly: names the specific
 * products in the 409 response rather than an opaque FK error.
 * ?dryRun=true performs the same check without deleting anything -- lets the
 * front-end find out whether this is even possible BEFORE showing a "are you
 * sure?" confirmation that a blocked deletion would make redundant. */
async function deleteSector(req, res, next) {
  try {
    const sectorId = Number(req.params.id);
    const productsUsingIt = await masterDataRepository.findProductsUsingSector(sectorId);
    if (productsUsingIt.length > 0) {
      return next(new ApiError(409,
        `Cannot delete this sector -- it's still the eligible sector for ${productsUsingIt.length} product${productsUsingIt.length === 1 ? '' : 's'}: ${productsUsingIt.join(', ')}. Change ${productsUsingIt.length === 1 ? 'that product' : 'those products'}' eligible sector first.`
      ));
    }
    if (req.query.dryRun === 'true') {
      return res.json({ safe: true });
    }
    await masterDataRepository.softDeleteSector(sectorId);
    translationRepository.purgeOrphansQuietly(['sector']);
    auditRepository.logAuditEntry(req.user.userId, 'Deleted sector', `Sector ID ${sectorId}`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** Body: { otAllowed: boolean, otherIncomeAllowed: boolean }. Updates one cell
 * of the sector x occupation matrix. Returns the full, freshly-read matrix
 * afterward (not just {success:true}) so the front-end can update its cached
 * state from an authoritative source rather than assuming its own optimistic
 * write matches what actually landed -- same reasoning as the old sector-only
 * endpoint this replaces. */
async function updateSectorOccupationIncomePolicy(req, res, next) {
  try {
    await masterDataRepository.upsertSectorOccupationIncomePolicy(
      req.params.sectorCode, req.params.occupationCode, req.body, req.user.username
    );
    auditRepository.logAuditEntry(req.user.userId, 'Changed sector income policy',
      `${req.params.sectorCode} / ${req.params.occupationCode}: OT ${req.body.otAllowed ? 'allowed' : 'disallowed'}, Other Income ${req.body.otherIncomeAllowed ? 'allowed' : 'disallowed'}`);
    res.json(await masterDataRepository.getSectorOccupationIncomePolicies());
  } catch (err) {
    next(err);
  }
}

/** Admin-management list -- active AND inactive occupations, unlike the
 * active-only list bundled into getAllMasterData() above. */
async function listOccupations(req, res, next) {
  try {
    res.json(await masterDataRepository.getAllOccupationsForAdmin());
  } catch (err) {
    next(err);
  }
}

async function createOccupation(req, res, next) {
  try {
    const { occupationId, code } = await masterDataRepository.createOccupation(req.body, req.user.username);
    auditRepository.logAuditEntry(req.user.userId, 'Added occupation', `${code} — ${req.body.label || code}`);
    res.status(201).json({ occupationId, code });
  } catch (err) {
    next(err);
  }
}

/** PUT /master-data/banks/:bankId/bulk-benchmark -- body: { benchmarkCode, categoryCode? | categoryId? }.
 * Points every benchmark-linked variable product of the bank (optionally just one category) at the chosen CBSL
 * benchmark in one transaction and reports how many products moved. */
async function bulkApplyBenchmark(req, res, next) {
  try {
    const bankId = Number(req.params.bankId);
    if (!Number.isInteger(bankId) || bankId <= 0) return next(new ApiError(400, 'Invalid bank id.'));
    const { benchmarkCode, categoryCode, categoryId } = req.body;
    if (categoryCode && categoryId != null) return next(new ApiError(400, 'Send either categoryCode or categoryId, not both.'));
    const category = categoryCode ? { code: String(categoryCode) } : (categoryId != null ? { id: Number(categoryId) } : null);
    if (category && category.id !== undefined && !Number.isInteger(category.id)) return next(new ApiError(400, 'categoryId must be a whole number.'));

    const r = await productRepository.bulkApplyBenchmark(bankId, benchmarkCode, category, req.user.username);
    if (r.updated > 0) {
      auditRepository.logAuditEntry(req.user.userId, 'Bulk applied benchmark',
        `${r.bankName}: ${r.benchmark.label} applied to ${r.updated} variable product${r.updated === 1 ? '' : 's'} (${category ? (category.code || 'category ' + category.id) : 'all categories'})`);
    }
    res.json(r);
  } catch (err) {
    next(err);
  }
}

/** GET /master-data/benchmark-rates -- the four CBSL benchmark rates plus how many products use each. */
async function listBenchmarkRates(req, res, next) {
  try {
    const [rates, usage] = await Promise.all([masterDataRepository.getBenchmarkRates(), masterDataRepository.getBenchmarkUsage()]);
    res.json(rates.map(r => ({ ...r, ProductCount: usage[r.Code] || 0 })));
  } catch (err) {
    next(err);
  }
}

/** PUT /master-data/benchmark-rates -- body: { rates: [{ code, rateValue, asOfDate, isConfirmed }] }.
 * Applies only genuine changes, logs one audit entry per changed benchmark, and returns the fresh list. */
async function updateBenchmarkRates(req, res, next) {
  try {
    const changes = await masterDataRepository.updateBenchmarkRates(req.body.rates, req.user.username);
    for (const c of changes) {
      const fmt = v => (v === null ? 'unset' : `${v}%`);
      const rateText = c.oldRate !== c.newRate ? `${fmt(c.oldRate)} -> ${fmt(c.newRate)}` : `${fmt(c.newRate)} (rate unchanged)`;
      auditRepository.logAuditEntry(req.user.userId, 'Changed benchmark rate',
        `${c.label}: ${rateText}, ${c.newConfirmed ? 'confirmed' : 'needs review'}`);
    }
    const [rates, usage] = await Promise.all([masterDataRepository.getBenchmarkRates(), masterDataRepository.getBenchmarkUsage()]);
    res.json({ changed: changes.length, rates: rates.map(r => ({ ...r, ProductCount: usage[r.Code] || 0 })) });
  } catch (err) {
    next(err);
  }
}

async function updateOccupation(req, res, next) {
  try {
    const occupationId = Number(req.params.id);
    const saved = await masterDataRepository.updateOccupation(occupationId, req.body, req.user.username);
    if (!saved) return next(new ApiError(404, 'Occupation not found.'));
    auditRepository.logAuditEntry(req.user.userId, 'Edited occupation', `${saved.Label} (${saved.Code}) — special scheme ${saved.IsSpecialScheme ? 'on' : 'off'}, ${saved.IsActive ? 'active' : 'inactive'}`);
    // Echo the row as stored so the console shows what the database really holds.
    res.json({ success: true, occupation: saved });
  } catch (err) {
    next(err);
  }
}

/** Blocks deletion while any active product still targets this occupation --
 * matches the same pattern used for deleting a whole company list -- and
 * returns 409 naming the specific products so the admin knows what to fix
 * first, rather than either silently orphaning those products' targeting or
 * throwing an opaque FK-constraint error. */
/** ?dryRun=true performs the same dependency check without deleting anything
 * -- see deleteSector()'s identical comment for why. */
async function deleteOccupation(req, res, next) {
  try {
    const occupationId = Number(req.params.id);
    const productsUsingIt = await masterDataRepository.findProductsUsingOccupation(occupationId);
    if (productsUsingIt.length > 0) {
      return next(new ApiError(409,
        `Cannot delete this occupation -- it's still targeted by ${productsUsingIt.length} product${productsUsingIt.length === 1 ? '' : 's'}: ${productsUsingIt.join(', ')}. Remove it from ${productsUsingIt.length === 1 ? 'that product' : 'those products'}' target occupations first.`
      ));
    }
    if (req.query.dryRun === 'true') {
      return res.json({ safe: true });
    }
    await masterDataRepository.softDeleteOccupation(occupationId);
    translationRepository.purgeOrphansQuietly(['occupation']);
    auditRepository.logAuditEntry(req.user.userId, 'Deleted occupation', `Occupation ID ${occupationId}`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/* ------------------------------- loan categories ------------------------------- */
/** GET /master-data/loan-categories -- every category (visible, hidden, coming soon) with product / lead counts. */
async function listLoanCategories(req, res, next) {
  try {
    res.json(await masterDataRepository.getAllLoanCategoriesForAdmin());
  } catch (err) { next(err); }
}

async function createLoanCategory(req, res, next) {
  try {
    const row = await masterDataRepository.createLoanCategory(req.body, req.user.username);
    auditRepository.logAuditEntry(req.user.userId, 'Added loan category', `${row.Code} — ${row.Label} (${row.IsEnabled ? 'open' : 'Coming Soon'})`);
    res.status(201).json({ success: true, category: row });
  } catch (err) { next(err); }
}

/** PUT /master-data/loan-categories/:id -- partial; see masterDataRepository.updateLoanCategory for the protected fields. */
async function updateLoanCategory(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return next(new ApiError(400, 'Invalid category id.'));
    const saved = await masterDataRepository.updateLoanCategory(id, req.body || {}, req.user.username);
    if (!saved) return next(new ApiError(404, 'Loan category not found.'));
    const { before, after } = saved;
    const changes = [];
    if (before.Label !== after.Label) changes.push(`name "${before.Label}" → "${after.Label}"`);
    if ((before.Description || '') !== (after.Description || '')) changes.push('description');
    if (before.IconClass !== after.IconClass) changes.push(`icon ${before.IconClass || '—'} → ${after.IconClass}`);
    if (!!before.IsEnabled !== !!after.IsEnabled) changes.push(after.IsEnabled ? 'opened for applicants' : 'set to Coming Soon');
    if (!!before.IsActive !== !!after.IsActive) changes.push(after.IsActive ? 'shown' : 'hidden');
    if (changes.length) auditRepository.logAuditEntry(req.user.userId, 'Edited loan category', `${after.Code}: ${changes.join(', ')}`);
    res.json({ success: true, category: after });
  } catch (err) { next(err); }
}

/** PUT /master-data/loan-categories/order   body { ids: [3,1,2,...] }  -- every category id, in the new Step 1 order. */
async function reorderLoanCategories(req, res, next) {
  try {
    await masterDataRepository.reorderLoanCategories(req.body.ids);
    auditRepository.logAuditEntry(req.user.userId, 'Reordered loan categories', `${req.body.ids.length} categories`);
    res.json({ success: true, categories: await masterDataRepository.getAllLoanCategoriesForAdmin() });
  } catch (err) { next(err); }
}

/** DELETE /master-data/loan-categories/:id[?dryRun=true]. Built-in categories and categories still used by a product or a
 * lead are refused with a clear 409 (hide them instead); ?dryRun=true only checks. */
async function deleteLoanCategory(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return next(new ApiError(400, 'Invalid category id.'));
    const cat = await masterDataRepository.getLoanCategoryById(id);
    if (!cat) return next(new ApiError(404, 'Loan category not found.'));
    if (cat.IsSystem) return next(new ApiError(409, `${cat.Label} is a built-in category and cannot be deleted. You can hide it or set it to Coming Soon instead.`));
    const use = await masterDataRepository.getLoanCategoryUsage(id);
    if (use.products > 0) return next(new ApiError(409, `Cannot delete ${cat.Label}: ${use.products} loan product${use.products === 1 ? ' is' : 's are'} still in this category. Move or delete ${use.products === 1 ? 'it' : 'them'} first, or hide the category instead.`));
    if (use.leads > 0) return next(new ApiError(409, `Cannot delete ${cat.Label}: ${use.leads} lead${use.leads === 1 ? '' : 's'} refer to it. Hide the category instead to keep that history.`));
    if (req.query.dryRun === 'true') return res.json({ safe: true });
    await masterDataRepository.deleteLoanCategory(id);
    translationRepository.purgeOrphansQuietly(['loan_category']);
    auditRepository.logAuditEntry(req.user.userId, 'Deleted loan category', `${cat.Code} — ${cat.Label}`);
    res.json({ success: true });
  } catch (err) { next(err); }
}

module.exports = {
  getAllMasterData, getSystemSettings, updateSystemSettings,
  listSectors, createSector, updateSector, deleteSector, updateSectorOccupationIncomePolicy,
  listOccupations, createOccupation, updateOccupation, deleteOccupation,
  listLoanCategories, createLoanCategory, updateLoanCategory, reorderLoanCategories, deleteLoanCategory,
  listBenchmarkRates, updateBenchmarkRates, bulkApplyBenchmark,
};
