const express = require('express');
const controller = require('../controllers/auditController');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// Read-only — any authenticated admin/editor can view the audit trail, but
// never write to it directly (entries are only ever created as a side effect
// of a real mutation, via auditRepository.logAuditEntry() called from each
// mutating controller — never from a request body a client controls).
router.get('/', requireAuth, requireRole('admin', 'editor'), controller.listRecent);

module.exports = router;
