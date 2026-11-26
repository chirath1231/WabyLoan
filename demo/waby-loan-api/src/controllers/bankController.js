const bankRepository = require('../repositories/bankRepository');
const auditRepository = require('../repositories/auditRepository');
const { ApiError } = require('../middleware/errorHandler');
const localization = require('../services/localizationService');
const translationRepository = require('../repositories/translationRepository');
const { isStaff } = require('../middleware/auth');
const { publicBankList, publicBankDetail } = require('../services/publicProjection');

/** Public read, two audiences (the route runs optionalAuth):
 *   anonymous            -> active banks only, public fields only (services/publicProjection.js)
 *   signed-in admin/editor -> everything the Admin Console edits; ?includeInactive=true also lists inactive banks. */
async function list(req, res, next) {
  try {
    const staff = isStaff(req);
    const includeInactive = staff && req.query.includeInactive === 'true';
    const banks = await bankRepository.getAllBanks({ includeInactive });
    const rows = staff ? banks : publicBankList(banks);
    // ?lang=si|ta adds NameLocal next to the English fields; English requests are returned untouched.
    const ctx = await localization.contextFor(req);
    res.json(ctx ? rows.map((b) => localization.localizeBank(b, ctx)) : rows);
  } catch (err) {
    next(err);
  }
}

async function getById(req, res, next) {
  try {
    const staff = isStaff(req);
    const bank = await bankRepository.getBankById(Number(req.params.bankId), { publicOnly: !staff });
    if (!bank) return next(new ApiError(404, 'Bank not found'));
    const row = staff ? bank : publicBankDetail(bank);
    const ctx = await localization.contextFor(req);
    res.json(ctx ? localization.localizeBank(row, ctx) : row);
  } catch (err) {
    next(err);
  }
}

async function create(req, res, next) {
  try {
    const bankId = await bankRepository.createBank(req.body, req.user.username);
    auditRepository.logAuditEntry(req.user.userId, 'Added bank', `Bank "${req.body.name}" (ID ${bankId})`);
    res.status(201).json({ bankId });
  } catch (err) {
    next(err);
  }
}

async function update(req, res, next) {
  try {
    await bankRepository.updateBank(Number(req.params.bankId), req.body, req.user.username);
    auditRepository.logAuditEntry(req.user.userId, 'Edited bank', `Bank "${req.body.name}" (ID ${req.params.bankId})`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** Blocks deletion while any active product still belongs to this bank --
 * mirrors the same pattern used for occupations, sectors, and company lists.
 * ?dryRun=true performs the same check without deleting anything -- lets the
 * front-end find out whether this is even possible BEFORE showing a "are you
 * sure?" confirmation that a blocked deletion would make redundant. */
async function remove(req, res, next) {
  try {
    const bankId = Number(req.params.bankId);
    const productsUsingIt = await bankRepository.findProductsUsingBank(bankId);
    if (productsUsingIt.length > 0) {
      return next(new ApiError(409,
        `Cannot delete this bank -- it still has ${productsUsingIt.length} product${productsUsingIt.length === 1 ? '' : 's'}: ${productsUsingIt.join(', ')}. Delete ${productsUsingIt.length === 1 ? 'that product' : 'those products'} first.`
      ));
    }
    if (req.query.dryRun === 'true') {
      return res.json({ safe: true });
    }
    await bankRepository.softDeleteBank(bankId);
    translationRepository.purgeOrphansQuietly(['bank']); // drop this bank's Sinhala/Tamil rows; never blocks or fails the delete
    auditRepository.logAuditEntry(req.user.userId, 'Deleted bank', `Bank ID ${bankId}`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

module.exports = { list, getById, create, update, remove };
