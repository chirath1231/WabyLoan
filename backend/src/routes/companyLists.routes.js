const express = require('express');
const controller = require('../controllers/companyListController');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// Public — powers the Step 2 employer autocomplete.
router.get('/employer-names', controller.getAllEmployerNames);

// Reads/writes scoped to one bank's lists. The full lists (every employer name, per bank) are staff-only: they are a bank's
// approved-employer policy and nothing in the applicant flow needs them (the Step 2 autocomplete uses /employer-names above).
router.get('/bank/:bankId', requireAuth, requireRole('admin', 'editor'), controller.listByBank);
router.post('/bank/:bankId', requireAuth, requireRole('admin', 'editor'), controller.createList);

// Entry-level operations, admin/editor only. These /entries/... routes are
// registered BEFORE the generic DELETE /:listId route below on purpose — Express
// matches routes in definition order, and /:listId is a wildcard that would
// otherwise shadow DELETE /entries/:entryId (matching "entries" itself as the
// listId) if it came first.
router.post('/:listId/entries', requireAuth, requireRole('admin', 'editor'), controller.addEntry);
router.post('/:listId/entries/bulk', requireAuth, requireRole('admin', 'editor'), controller.bulkImport);
router.put('/entries/:entryId', requireAuth, requireRole('admin', 'editor'), controller.updateEntry);
router.delete('/entries/:entryId', requireAuth, requireRole('admin', 'editor'), controller.removeEntry);

// Whole-list delete — checked server-side against any product still referencing
// this list before it's allowed to proceed (see companyListController.deleteList).
router.delete('/:listId', requireAuth, requireRole('admin', 'editor'), controller.deleteList);

module.exports = router;
