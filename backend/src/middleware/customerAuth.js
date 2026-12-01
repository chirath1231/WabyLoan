/**
 * Customer (public website) sessions. Kept apart from staff auth (middleware/auth.js):
 *   - customer tokens carry { customerId, typ: 'customer' } and audience 'customer';
 *   - staff auth rejects any token with typ 'customer', and this middleware rejects staff tokens (no audience),
 *     so neither kind of token can be used in place of the other.
 */
const jwt = require('jsonwebtoken');
const { ApiError } = require('./errorHandler');
const customerRepository = require('../repositories/customerRepository');

const AUDIENCE = 'customer';

function signCustomerToken(customer) {
  return jwt.sign(
    { customerId: customer.CustomerId, typ: 'customer' },
    process.env.JWT_SECRET,
    { audience: AUDIENCE, expiresIn: process.env.CUSTOMER_JWT_EXPIRES_IN || '7d' }
  );
}

function requireCustomer(req, res, next) {
  const [scheme, token] = String(req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) return next(new ApiError(401, 'Please sign in.'));
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { audience: AUDIENCE });
  } catch {
    return next(new ApiError(401, 'Your session has expired. Please sign in again.'));
  }
  const id = Number(payload && payload.customerId);
  if (payload.typ !== 'customer' || !Number.isInteger(id) || id <= 0) return next(new ApiError(401, 'Please sign in.'));
  customerRepository.findById(id).then((row) => {
    if (!row || !row.IsActive) return next(new ApiError(401, 'This account is no longer active.'));
    req.customer = row;
    next();
  }, next);
}

module.exports = { signCustomerToken, requireCustomer };
