const express = require('express');
const controller = require('../controllers/authController');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { ipLimiter } = require('../middleware/loginGuard');

const router = express.Router();

router.post('/login', ipLimiter, validateBody({
  username: { required: true, type: 'string' },
  password: { required: true, type: 'string' },
}), controller.login);

// Only an existing admin can create new accounts — no public self-registration
// for an internal admin console.
router.post('/users', requireAuth, requireRole('admin'), validateBody({
  username: { required: true, type: 'string' },
  email: { required: true, type: 'string' },
  password: { required: true, type: 'string' },
  role: { type: 'string', oneOf: ['admin', 'editor', 'viewer'] },
}), controller.createUser);

router.get('/users', requireAuth, requireRole('admin'), controller.listUsers);

// Role / active flag / password reset. Self-demotion and removing the last admin are refused in the controller.
router.patch('/users/:userId', requireAuth, requireRole('admin'), validateBody({
  role: { type: 'string', oneOf: ['admin', 'editor', 'viewer'] },
  isActive: { type: 'boolean' },
  password: { type: 'string' },
}), controller.updateUser);

module.exports = router;
