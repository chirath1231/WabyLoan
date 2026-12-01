const express = require('express');
const controller = require('../controllers/translationController');
const { requireAuth, requireRole } = require('../middleware/auth');

/** Localization Manager. Admin only -- translations are applicant-facing wording, so editors and viewers cannot change them.
 *  The public, read-only side lives in the existing endpoints (?lang=), not here. */
const router = express.Router();
router.use(requireAuth, requireRole('admin'));

router.get('/summary', controller.summary);
router.get('/export', controller.exportCsv);
router.post('/import', controller.importCsv);
router.post('/cleanup', controller.cleanup);
router.get('/', controller.list);
router.put('/:type/:key', controller.save);

module.exports = router;
