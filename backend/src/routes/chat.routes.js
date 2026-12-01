const express = require('express');
const controller = require('../controllers/chatController');
const { quota } = require('../middleware/chatQuota');
const { requireAuth, requireRole } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');

/**
 * Mounted in app.js BEFORE the global JSON parser, so the per-IP burst check runs before any body is read, and the body this
 * route does read is capped at 16 KB (a message is at most 500 characters; history, 6 x 500). Parser errors are translated to
 * the same { error } shape as everything else (400 for bad JSON, 413 for too large) instead of surfacing as a 500.
 */
function createRouter(deps = {}) {
  const q = deps.quota || quota;
  const c = deps.controller || controller;
  const router = express.Router();
  router.get('/suggestions', q.suggestMiddleware, c.suggestions);
  router.post('/', q.burstMiddleware, express.json({ limit: '16kb' }), c.chat);
  router.get('/stats', requireAuth, requireRole('admin'), c.stats);
  router.use((err, req, res, next) => {
    if (err && err.type === 'entity.too.large') return next(new ApiError(413, 'That message is too large.'));
    if (err && err.type === 'entity.parse.failed') return next(new ApiError(400, 'The request body is not valid JSON.'));
    return next(err);
  });
  return router;
}

module.exports = createRouter();
module.exports.createRouter = createRouter;
