const express = require('express');
const multer = require('multer');
const controller = require('../controllers/ocrController');
const { ApiError } = require('../middleware/errorHandler');
const { quota } = require('../middleware/ocrQuota');

const router = express.Router();

// Memory storage (not disk storage) — the buffer lives only in process memory
// for the duration of the request and is never written anywhere, matching
// the "never persisted" requirement directly at the transport layer rather
// than relying on remembering to delete a temp file afterward.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB — generous even before client-side resizing; a bare backstop, not the primary size control (that's the client-side canvas resize)
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      return cb(new ApiError(400, 'Only image files are accepted for payslip extraction.'));
    }
    cb(null, true);
  },
});

// Anonymous by design (applicants reach Step 3 before unlocking), so it is rate-limited instead: per-IP burst, per-IP daily and a
// global daily cap, all checked BEFORE the upload is read. See middleware/ocrQuota.js.
router.post('/extract-payslip', quota.middleware, (req, res, next) => {
  upload.single('payslip')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new ApiError(400, 'The payslip image is too large (max 8MB).'));
      }
      return next(new ApiError(400, err.message));
    }
    if (err) return next(err);
    next();
  });
}, controller.extractPayslip);

module.exports = router;
