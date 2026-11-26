const express = require('express');
const controller = require('../controllers/bankController');
const { requireAuth, optionalAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');

const router = express.Router();

const bankSchema = {
  bankCode: { required: true, type: 'string' },
  name: { required: true, type: 'string' },
  shortName: { required: true, type: 'string' },
  bankType: { required: true, type: 'string', oneOf: ['bank', 'finance'] },
};

// Public — the applicant-facing app needs the bank list to render Step 5. optionalAuth: anonymous callers get active banks with
// public fields only; a signed-in admin/editor gets the full rows the Admin Console edits (see bankController).
router.get('/', optionalAuth, controller.list);
router.get('/:bankId', optionalAuth, controller.getById);

// Admin-only writes.
router.post('/', requireAuth, requireRole('admin'), validateBody(bankSchema), controller.create);
router.put('/:bankId', requireAuth, requireRole('admin', 'editor'), controller.update);
router.delete('/:bankId', requireAuth, requireRole('admin'), controller.remove);

module.exports = router;
