const express = require('express');
const controller = require('../controllers/masterDataController');
const { requireAuth, optionalAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');

const router = express.Router();

// Public/read-only — every dropdown on the front-end fetches from here on load.
router.get('/', controller.getAllMasterData);
// Anonymous: only the consumer-facing keys. Signed-in admin/editor: every setting plus _meta (see masterDataController).
router.get('/settings', optionalAuth, controller.getSystemSettings);
// Admin-only (not editor) — these are global config affecting every applicant
// system-wide, not a single record like a bank or product.
router.put('/settings', requireAuth, requireRole('admin'), controller.updateSystemSettings);
// Sectors admin management — CRUD for MasterSectors, distinct from the
// active-only sectors list bundled into GET / above. Admin-only (not editor),
// matching the same sensitivity tier as /settings, since a sector affects
// eligibility system-wide, not a single record.
const sectorSchema = {
  // code is intentionally optional here, same reasoning as occupationSchema
  // below — createSector() derives it server-side from Label when absent.
  code: { type: 'string' },
  label: { required: true, type: 'string' },
  isActive: { type: 'boolean' },
};
router.get('/sectors', requireAuth, requireRole('admin'), controller.listSectors);
router.post('/sectors', requireAuth, requireRole('admin'), validateBody(sectorSchema), controller.createSector);
router.put('/sectors/:id', requireAuth, requireRole('admin'), validateBody(sectorSchema), controller.updateSector);
router.delete('/sectors/:id', requireAuth, requireRole('admin'), controller.deleteSector);
// One cell of the sector x occupation income-policy matrix — replaces the old
// sector-only /sector-income-policies/:sectorCode endpoint entirely.
router.put('/sector-occupation-income-policies/:sectorCode/:occupationCode', requireAuth, requireRole('admin'),
  validateBody({ otAllowed: { type: 'boolean' }, otherIncomeAllowed: { type: 'boolean' } }),
  controller.updateSectorOccupationIncomePolicy);

// Occupations admin management — CRUD for MasterOccupations, distinct from the
// active-only occupations list bundled into GET / above. Admin-auth gated since
// there's no end-user-facing reason to see inactive occupations.
const occupationSchema = {
  // code is intentionally optional here — the front-end no longer sends it at all;
  // createOccupation() derives it server-side from Label when it's absent. Making
  // it required here would 400 every "Add occupation" request before it ever
  // reached that fallback logic.
  code: { type: 'string' },
  label: { required: true, type: 'string' },
  isSpecialScheme: { type: 'boolean' },
  isActive: { type: 'boolean' },
};
// CBSL benchmark rates (Weekly / Monthly / 6-Month / Annual AWPLR). Read is open to editors too (the product drawer
// shows the live value next to the benchmark picker); changing a rate is admin-only because it re-prices every
// variable-rate product on that benchmark at once.
router.get('/benchmark-rates', requireAuth, requireRole('admin', 'editor'), controller.listBenchmarkRates);
router.put('/benchmark-rates', requireAuth, requireRole('admin'), validateBody({ rates: { required: true, type: 'array' } }), controller.updateBenchmarkRates);
// Bulk-assign one benchmark to a bank's benchmark-linked variable products (optionally one category). Admin-only:
// it re-prices many products at once.
router.put('/banks/:bankId/bulk-benchmark', requireAuth, requireRole('admin'),
  validateBody({ benchmarkCode: { required: true, type: 'string' }, categoryCode: { type: 'string' }, categoryId: { type: 'number' } }),
  controller.bulkApplyBenchmark);

router.get('/occupations', requireAuth, requireRole('admin', 'editor'), controller.listOccupations);
router.post('/occupations', requireAuth, requireRole('admin', 'editor'), validateBody(occupationSchema), controller.createOccupation);
router.put('/occupations/:id', requireAuth, requireRole('admin', 'editor'), validateBody(occupationSchema), controller.updateOccupation);
router.delete('/occupations/:id', requireAuth, requireRole('admin'), controller.deleteOccupation);

// Loan categories (Step 1 cards). Admin-only: a category affects what every applicant can choose. NOTE: /order is registered
// BEFORE /:id so "order" is never read as an id.
const categorySchema = {
  code: { type: 'string' },          // only accepted when it equals the stored code (codes are permanent)
  label: { type: 'string' },
  description: { type: 'string' },
  iconClass: { type: 'string' },
  formProfile: { type: 'string' },   // only accepted when unchanged (custom categories are always 'standard')
  isEnabled: { type: 'boolean' },
  isActive: { type: 'boolean' },
};
router.get('/loan-categories', requireAuth, requireRole('admin'), controller.listLoanCategories);
router.post('/loan-categories', requireAuth, requireRole('admin'), validateBody({ ...categorySchema, label: { required: true, type: 'string' } }), controller.createLoanCategory);
router.put('/loan-categories/order', requireAuth, requireRole('admin'), validateBody({ ids: { required: true, type: 'array' } }), controller.reorderLoanCategories);
router.put('/loan-categories/:id', requireAuth, requireRole('admin'), validateBody(categorySchema), controller.updateLoanCategory);
router.delete('/loan-categories/:id', requireAuth, requireRole('admin'), controller.deleteLoanCategory);

module.exports = router;
