/**
 * src/middleware/auth.js
 *
 * requireAuth    -- a valid Bearer token AND an account that is still active in the database RIGHT NOW. The role used by
 *                   requireRole() is the one stored in the database, not the one baked into the token, so a deactivated,
 *                   deleted or demoted account loses access on its very next request instead of keeping it for the whole
 *                   JWT lifetime. If the database cannot be reached the request fails (it never falls back to the token).
 * optionalAuth   -- for the PUBLIC read endpoints that return richer data to signed-in staff. A missing, expired or
 *                   rejected token is simply "anonymous"; it never produces a 401 there (an applicant must not be broken
 *                   by a stale admin token).
 * isStaff(req)   -- true for an authenticated admin or editor.
 * requireRole()  -- unchanged: use after requireAuth.
 */
const jwt = require('jsonwebtoken');
const { ApiError } = require('./errorHandler');
const userRepository = require('../repositories/userRepository');
const adminEmailRepository = require('../repositories/adminEmailRepository');

const STAFF_ROLES = ['admin', 'editor'];

function bearerToken(req) {
  const [scheme, token] = String(req.headers.authorization || '').split(' ');
  return scheme === 'Bearer' && token ? token : null;
}

/** Resolves the request's user from the token + the database. Throws ApiError(401) for anything not allowed through. */
async function authenticate(req) {
  const token = bearerToken(req);
  if (!token) throw new ApiError(401, 'Missing or malformed Authorization header');
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    throw new ApiError(401, 'Invalid or expired token');
  }
  if (payload && payload.typ === 'customer') throw new ApiError(401, 'Invalid or expired token');   // website account, not staff
  const userId = Number(payload && payload.userId);
  if (!Number.isInteger(userId) || userId <= 0) throw new ApiError(401, 'Invalid or expired token');
  const row = await userRepository.findById(userId);   // a database error propagates -> 500, never a silent pass
  if (!row || !row.IsActive) throw new ApiError(401, 'This account is no longer active. Please sign in again.');
  // Sessions opened through the AdminEmails allow-list (POST /api/customers/admin-session) last only while the email
  // is still listed: removing it from "AdminEmails" ends access on the next request, not when the token expires.
  if (payload.via === 'admin-email' && !(await adminEmailRepository.isAdminEmail(row.Email))) {
    throw new ApiError(401, 'This account no longer has access to the admin console.');
  }
  return { userId: row.UserId, username: row.Username, role: row.Role };
}

function requireAuth(req, res, next) {
  authenticate(req).then((user) => { req.user = user; next(); }, next);
}

function optionalAuth(req, res, next) {
  if (!bearerToken(req)) return next();
  authenticate(req).then((user) => { req.user = user; next(); }, () => next());
}

function isStaff(req) {
  return !!(req && req.user && STAFF_ROLES.includes(req.user.role));
}

/**
 * Use after requireAuth. Pass the roles allowed to hit this route, e.g.
 * requireRole('admin') or requireRole('admin', 'editor').
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return next(new ApiError(401, 'Not authenticated'));
    if (!allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, `Requires one of these roles: ${allowedRoles.join(', ')}`));
    }
    next();
  };
}

module.exports = { requireAuth, optionalAuth, requireRole, isStaff, STAFF_ROLES };
