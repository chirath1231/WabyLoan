const productRepository = require('../repositories/productRepository');
const auditRepository = require('../repositories/auditRepository');
const { ApiError } = require('../middleware/errorHandler');
const { isUniqueViolation } = require('../config/db');
const localization = require('../services/localizationService');
const translationRepository = require('../repositories/translationRepository');
const { isStaff } = require('../middleware/auth');
const { publicProduct } = require('../services/publicProjection');

/** Public read, two audiences (the route runs optionalAuth). Anonymous callers only ever see LIVE products of ACTIVE banks
 *  (not suspended, not inactive, not deleted), reduced to the public fields; signed-in admin/editor get the full rows. */
async function listByBank(req, res, next) {
  try {
    const staff = isStaff(req);
    const products = await productRepository.getProductsByBank(Number(req.params.bankId), { publicOnly: !staff });
    const rows = staff ? products : products.map(publicProduct);
    // ?lang=si|ta adds NameLocal / remarksLocal next to the English fields; English requests are returned untouched.
    const ctx = await localization.contextFor(req);
    res.json(ctx ? rows.map((p) => localization.localizeProduct(p, ctx)) : rows);
  } catch (err) {
    next(err);
  }
}

async function getById(req, res, next) {
  try {
    const staff = isStaff(req);
    const product = await productRepository.getProductById(Number(req.params.productId), { publicOnly: !staff });
    // The URL carries a bank id too: a product fetched through another bank's path is not found, never served.
    if (!product || (req.params.bankId !== undefined && Number(req.params.bankId) !== Number(product.BankId))) return next(new ApiError(404, 'Product not found'));
    const row = staff ? product : publicProduct(product);
    const ctx = await localization.contextFor(req);
    res.json(ctx ? localization.localizeProduct(row, ctx) : row);
  } catch (err) {
    next(err);
  }
}

async function create(req, res, next) {
  try {
    const productId = await productRepository.createProduct(Number(req.params.bankId), req.body, req.user.username);
    // Fired after the mutation succeeds, not awaited inline with it -- a slow or
    // failed audit write should never delay or fail the response to the admin
    // for an action that already completed correctly (logAuditEntry itself
    // never throws, but keeping this out of the critical path is the right
    // shape regardless).
    auditRepository.logAuditEntry(req.user.userId, 'Added loan product', `Product "${req.body.name}" (ID ${productId})`);
    res.status(201).json({ productId });
  } catch (err) {
    if (isUniqueViolation(err)) return next(new ApiError(409, `Another product of this bank already uses the code "${String(req.body.productCode || '').slice(0, 50)}". Choose a different product code.`));
    next(err);
  }
}

/** Full update of an existing product -- every one of the 44 fields, plus target
 * occupations and remarks. Previously missing entirely, which is why every edit
 * to an existing product 404'd against this backend. */
async function update(req, res, next) {
  try {
    const { tiersChanged } = await productRepository.updateProduct(Number(req.params.productId), req.body, req.user.username);
    // tiersChanged comes from replaceProductInterestRateTiers()'s own
    // before/after comparison -- gives a rate-tier change its own clear
    // mention rather than leaving it implicit inside a generic "product
    // edited" entry, per the request's specific callout for tier replacements.
    const detail = `Product "${req.body.name}" (ID ${req.params.productId})${tiersChanged ? ' — rate tiers updated' : ''}${req.body.ratesEffectiveDate !== undefined ? ` — rates effective ${req.body.ratesEffectiveDate ? String(req.body.ratesEffectiveDate).slice(0, 10) : 'cleared'}` : ''}`;
    auditRepository.logAuditEntry(req.user.userId, 'Edited loan product', detail);
    res.json({ success: true });
  } catch (err) {
    if (isUniqueViolation(err)) return next(new ApiError(409, `Another product of this bank already uses the code "${String(req.body.productCode || '').slice(0, 50)}". Choose a different product code.`));
    next(err);
  }
}

async function remove(req, res, next) {
  try {
    const productId = Number(req.params.productId);
    await productRepository.softDeleteProduct(productId);
    translationRepository.purgeOrphansQuietly(['product']); // drop this product's Sinhala/Tamil rows; never blocks or fails the delete
    auditRepository.logAuditEntry(req.user.userId, 'Deleted loan product', `Product ID ${productId}`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

module.exports = { listByBank, getById, create, update, remove };
