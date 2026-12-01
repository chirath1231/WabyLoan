const express = require('express');
const cors = require('cors');
const morgan = require('morgan');

const routes = require('./routes');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { unlockGate } = require('./middleware/unlockGate'); // <-- NEW (line 1 of 2)
const { securityHeaders, serveFrontend } = require('./middleware/frontendServing');
const { buildCorsOptions, logCorsPolicy } = require('./middleware/corsConfig');

const app = express();

// Behind a tunnel / reverse proxy (Cloudflare Tunnel, ngrok, nginx) every request reaches Express from the proxy's
// address unless it is told to trust X-Forwarded-For; the per-IP limits (OTP, email-report) would then be shared by
// ALL testers. Set TRUST_PROXY=1 (one hop) when exposing the server through a tunnel; leave unset for plain localhost.
if (process.env.TRUST_PROXY) {
  const v = process.env.TRUST_PROXY.trim();
  app.set('trust proxy', /^\d+$/.test(v) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v);
}

app.use(securityHeaders()); // helmet, with a CSP that fits waby-loan.html (see middleware/frontendServing.js)
// CORS_ORIGIN: one origin, a comma-separated list, or *. In production an UNSET value means no cross-origin access (it
// used to mean "*"); see middleware/corsConfig.js.
logCorsPolicy();
app.use(cors(buildCorsOptions()));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
// The assistant's router reads its own (16 KB) body after its per-IP burst check, so it is mounted BEFORE the global parser.
app.use('/api/chat', require('./routes/chat.routes'));
app.use(express.json({ limit: '5mb' })); // generous limit to comfortably fit a bulk company-list import payload

// Local hosting of the page + locales/ at http://localhost:4000/ (SERVE_FRONTEND=false turns it off).
serveFrontend(app);

// Must come BEFORE the /api router: it wraps res.json for this one route so a
// not-yet-unlocked applicant only ever receives the top offers in full.
app.use('/api/eligibility/evaluate', unlockGate); // <-- NEW (line 2 of 2)

app.use('/api', routes);
app.use('/api/ocr', require('./routes/ocr.routes'));
app.use('/api/audit-logs', require('./routes/audit.routes'));
app.use('/api/translations', require('./routes/translations.routes')); // Localization Manager (admin only)

app.use(notFoundHandler);
app.use(errorHandler); // must be registered last — Express identifies error middleware by its 4-arg signature

module.exports = app;
