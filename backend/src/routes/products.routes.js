const express = require('express');
const controller = require('../controllers/productController');
const { requireAuth, optionalAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { ApiError } = require('../middleware/errorHandler');

// mergeParams so :bankId from the parent router (banks.routes.js) is visible here.
const router = express.Router({ mergeParams: true });

const productSchema = {
  productCode: { required: true, type: 'string' },
  name: { required: true, type: 'string' },
  category: { required: true, type: 'string' },
};

// A product's actual pricing now lives entirely in ProductInterestRateTiers —
// Rate/FixedRate/VariableRate no longer exist on LoanProducts at all (see
// productRepository.js), so there's no longer a flat rate value to check here.
// This is the tiered-era equivalent of the old requireAtLeastOneRate: fails
// fast, before a DB connection/transaction is ever opened, if the admin
// submitted no tiers whatsoever. Per-tier correctness (contiguous ranges, each
// tier having either a flat rate or a margin) is still enforced by
// replaceProductInterestRateTiers() itself as the authoritative check — this
// route-level guard only catches the "sent nothing at all" case early.
function requireAtLeastOneTier(req, res, next) {
  const tiers = req.body?.interestRateTiers;
  if (!Array.isArray(tiers) || tiers.length === 0) {
    return next(new ApiError(400, 'A product must have at least one interest rate tier (Fixed or Variable).'));
  }
  next();
}

// Public reads are trimmed: live products of active banks, public fields only. Signed-in admin/editor get everything.
router.get('/', optionalAuth, controller.listByBank);
router.get('/:productId', optionalAuth, controller.getById);
router.post('/', requireAuth, requireRole('admin', 'editor'), validateBody(productSchema), requireAtLeastOneTier, controller.create);
router.put('/:productId', requireAuth, requireRole('admin', 'editor'), validateBody(productSchema), requireAtLeastOneTier, controller.update);
router.delete('/:productId', requireAuth, requireRole('admin'), controller.remove);

module.exports = router;
