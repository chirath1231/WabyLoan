const express = require('express');

const bankRoutes = require('./banks.routes');
const productRoutes = require('./products.routes');
const companyListRoutes = require('./companyLists.routes');
const masterDataRoutes = require('./masterData.routes');
const eligibilityRoutes = require('./eligibility.routes');
const leadRoutes = require('./leads.routes');
const authRoutes = require('./auth.routes');

const router = express.Router();

router.get('/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

router.use('/auth', authRoutes);
router.use('/customers', require('./customers.routes'));   // public website accounts (not staff)
router.use('/master-data', masterDataRoutes);
router.use('/banks', bankRoutes);
// Nested so :bankId from the URL is available inside products.routes.js via mergeParams.
router.use('/banks/:bankId/products', productRoutes);
router.use('/company-lists', companyListRoutes);
router.use('/eligibility', eligibilityRoutes);
router.use('/leads', leadRoutes);

module.exports = router;
