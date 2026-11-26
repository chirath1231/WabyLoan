/**
 * Custom error class for expected, client-facing failures (bad input, not
 * found, unauthorized) — anything else that reaches the handler is treated
 * as an unexpected server error and its details are NOT leaked to the client.
 */
class ApiError extends Error {
  constructor(statusCode, message, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

/* eslint-disable no-unused-vars */
function errorHandler(err, req, res, next) {
  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({
      error: err.message,
      details: err.details || undefined,
    });
  }

  // pg errors carry a `.code` (PostgreSQL SQLSTATE, e.g. 23505) and `.detail` — surface a
  // generic message to the client but log the real one server-side for debugging.
  console.error('Unhandled error:', err);
  const isDev = process.env.NODE_ENV !== 'production';
  return res.status(500).json({
    error: 'Internal server error',
    ...(isDev ? { debug: err.message } : {}),
  });
}

function notFoundHandler(req, res) {
  res.status(404).json({ error: `No route for ${req.method} ${req.originalUrl}` });
}

module.exports = { ApiError, errorHandler, notFoundHandler };
