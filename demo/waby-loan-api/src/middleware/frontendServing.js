/**
 * Local-development hosting of the front-end from the API itself, so testers open http://localhost:4000/ and
 * the page, the translation files and the API all share ONE origin (no CORS, Google sign-in works, and the
 * page's own API_BASE auto-detection resolves to "/api").
 *
 * Two exports, wired up in src/app.js:
 *   securityHeaders()   -> a helmet() configured for what waby-loan.html actually loads
 *   serveFrontend(app)  -> GET /, /index.html, /waby-loan.html and GET /locales/<lang>.json
 *
 * Only those routes are served. The project root also holds .env, src/, server.js and package.json, so the
 * directory is deliberately NOT exposed as a whole.
 *
 * Environment (all optional):
 *   SERVE_FRONTEND=true    REQUIRED to serve the page at all. Unset/anything else = API only (the safe default).
 *   FRONTEND_DIR=...       folder holding waby-loan.html and locales/ (default: the project root)
 *   CSP_ALLOW_EVAL=false   drop 'unsafe-eval' from script-src. The Tailwind Play CDN script may need it, so it is
 *                          ON by default for local work; switch it off once Tailwind is compiled to a CSS file.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');

const GOOGLE_SIGNIN = 'https://accounts.google.com/gsi/';

function securityHeaders() {
  const allowEval = process.env.CSP_ALLOW_EVAL !== 'false';
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        // The page is one big inline <script>, plus Tailwind's CDN build, SheetJS (xlsx) and Google sign-in.
        scriptSrc: ["'self'", "'unsafe-inline'", ...(allowEval ? ["'unsafe-eval'"] : []),
          'https://cdn.tailwindcss.com', 'https://cdnjs.cloudflare.com', GOOGLE_SIGNIN],
        scriptSrcAttr: ["'unsafe-inline'"],
        // Tailwind injects <style>; Google Fonts + Font Awesome + the Google sign-in button bring stylesheets.
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdnjs.cloudflare.com', GOOGLE_SIGNIN + 'style'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com'],
        // Bank logos are admin-entered URLs on any https host; uploaded payslip previews are blob: URLs.
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        mediaSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'", GOOGLE_SIGNIN],
        frameSrc: ["'self'", GOOGLE_SIGNIN],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        // helmet's default "upgrade-insecure-requests" would turn http://localhost fetches into https and fail.
        upgradeInsecureRequests: null,
      },
    },
    // The default "same-origin" COOP severs the window.opener link Google's sign-in popup needs.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    // Lets a page opened from file:// or another local port still read API responses during testing.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });
}

function frontendDir() {
  return path.resolve(process.env.FRONTEND_DIR || path.join(__dirname, '..', '..'));
}

function serveFrontend(app) {
  if (String(process.env.SERVE_FRONTEND || '').trim().toLowerCase() !== 'true') return false;
  const dir = frontendDir();
  const page = path.join(dir, 'waby-loan.html');
  if (!fs.existsSync(page)) {
    console.warn(`[frontend] ${page} not found, so the page is NOT being served. Put waby-loan.html (and locales/) there or set FRONTEND_DIR.`);
    return false;
  }
  const noCache = (res) => res.setHeader('Cache-Control', 'no-cache');   // always pick up edits while developing

  // The page finds its API from <meta name="waby-api-base">. Served from here the answer is always "/api"
  // (same origin, whatever hostname or tunnel the tester typed: localhost:4000, a LAN IP, *.trycloudflare.com,
  // an ngrok URL), so the empty meta is stamped with it. Re-read only when the file changes on disk.
  const META = /<meta\s+name="waby-api-base"\s+content="[^"]*"\s*>/i;
  let cache = { mtimeMs: -1, html: '' };
  const pageHtml = () => {
    const mtimeMs = fs.statSync(page).mtimeMs;
    if (mtimeMs !== cache.mtimeMs) {
      const raw = fs.readFileSync(page, 'utf8');
      cache = { mtimeMs, html: META.test(raw) ? raw.replace(META, '<meta name="waby-api-base" content="/api">') : raw };
    }
    return cache.html;
  };
  app.get(['/', '/index.html', '/waby-loan.html'], (req, res, next) => {
    try { noCache(res); res.type('html').send(pageHtml()); } catch (err) { next(err); }
  });

  // Translation dictionaries only: /locales/en.json, si.json, ta.json (a two/three-letter code, optional region).
  app.use('/locales', (req, res, next) => (/^\/[a-z]{2,3}(-[A-Za-z0-9]+)?\.json$/.test(req.path) ? next() : res.status(404).json({ error: 'Not found' })));
  app.use('/locales', express.static(path.join(dir, 'locales'), { index: false, dotfiles: 'ignore', setHeaders: noCache }));

  app.get('/favicon.ico', (req, res) => res.status(204).end());
  console.log(`[frontend] serving ${page} at / and ${path.join(dir, 'locales')} at /locales`);
  return true;
}

module.exports = { securityHeaders, serveFrontend, frontendDir };
