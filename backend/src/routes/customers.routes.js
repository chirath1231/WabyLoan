const express = require('express');
const controller = require('../controllers/customerController');
const { validateBody } = require('../middleware/validate');
const { ipLimiter } = require('../middleware/loginGuard');
const { requireCustomer } = require('../middleware/customerAuth');

// Public customer accounts for the website. Staff accounts are /api/auth (admin console).
const router = express.Router();

router.get('/config', controller.config);

router.post('/register', ipLimiter, validateBody({
  fullName: { required: true, type: 'string' },
  email: { required: true, type: 'string' },
  password: { required: true, type: 'string' },
}), controller.register);

router.post('/login', ipLimiter, validateBody({
  email: { required: true, type: 'string' },
  password: { required: true, type: 'string' },
}), controller.login);

router.post('/google', ipLimiter, validateBody({
  credential: { required: true, type: 'string' },
}), controller.google);

router.get('/me', requireCustomer, controller.me);
router.get('/admin-access', requireCustomer, controller.adminAccess);
router.post('/admin-session', ipLimiter, requireCustomer, controller.adminSession);

module.exports = router;
