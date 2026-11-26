/**
 * Vercel serverless entry point.
 *
 * Vercel runs every file in /api as a function. vercel.json rewrites ALL incoming paths (/, /locales/*, /api/*)
 * to this one function, and Express then routes them exactly as it does locally -- so the page, the translation
 * files and the API keep sharing one origin, just like http://localhost:4000.
 *
 * No app.listen() here: Vercel calls the exported app with each request. The database pool is created lazily on
 * the first query and reused while the function instance stays warm.
 */
require('dotenv').config();

module.exports = require('../src/app');
