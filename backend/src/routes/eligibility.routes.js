const express = require('express');
const controller = require('../controllers/eligibilityController');

const router = express.Router();

// Public — the core Step 5 calculation. No auth required since this is the
// applicant-facing calculator, not an admin operation.
router.post('/evaluate', controller.evaluate);

module.exports = router;
