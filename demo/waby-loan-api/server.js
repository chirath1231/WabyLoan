require('dotenv').config();
const app = require('./src/app');
const { ping } = require('./src/config/db');

const PORT = process.env.PORT || 4000;

// Local / traditional-server entry point (npm start, npm run dev).
// On Vercel this file is NOT used -- api/index.js exports the same Express app as a serverless function.
async function start() {
  try {
    // Fail fast at startup if the DB is unreachable, rather than accepting
    // requests that will all error out on their first query.
    await ping();
    console.log('Connected to PostgreSQL (Supabase).');
    app.listen(PORT, () => {
      console.log(`Waby Loan API listening on port ${PORT} (${process.env.NODE_ENV || 'development'})`);
    });
  } catch (err) {
    console.error('Failed to connect to PostgreSQL — server not started.', err.message);
    process.exit(1);
  }
}

start();
