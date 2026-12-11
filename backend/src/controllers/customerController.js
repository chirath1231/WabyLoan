/**
 * Public customer accounts: register / sign in with email + password, or continue with Google.
 * Staff sign-in for the admin console is authController.js and is unrelated.
 */
const bcrypt = require('bcryptjs');
const customerRepository = require('../repositories/customerRepository');
const adminEmailRepository = require('../repositories/adminEmailRepository');
const unlockService = require('../services/unlockService');
const { isUniqueViolation } = require('../config/db');
const { ApiError } = require('../middleware/errorHandler');
const { guard: loginGuard } = require('../middleware/loginGuard');
const { signCustomerToken } = require('../middleware/customerAuth');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const BAD_LOGIN = 'Incorrect email or password.';
// Every failed sign-in costs one bcrypt comparison, so response time does not reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

// Lockout counters are shared with staff sign-in; the prefix keeps the two sets of names apart.
const guardKey = (email) => `customer:${email}`;

const shape = (c) => ({ customerId: c.CustomerId, fullName: c.FullName, email: c.Email });
const session = (c) => ({ token: signCustomerToken(c), customer: shape(c) });
const normEmail = (v) => String(v || '').trim().toLowerCase();

async function register(req, res, next) {
  try {
    const fullName = String(req.body.fullName || '').trim().replace(/\s+/g, ' ');
    const email = normEmail(req.body.email);
    const password = String(req.body.password || '');
    if (fullName.length < 2 || fullName.length > 100) throw new ApiError(400, 'Please enter your full name.');
    if (!EMAIL_RE.test(email) || email.length > 254) throw new ApiError(400, 'Please enter a valid email address.');
    if (password.length < MIN_PASSWORD_LENGTH) throw new ApiError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (password.length > 128) throw new ApiError(400, 'Password is too long.');

    const passwordHash = await bcrypt.hash(password, 12);
    let customer;
    try {
      customer = await customerRepository.create({ fullName, email, passwordHash });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiError(409, 'An account with this email already exists. Please sign in.');
      throw err;
    }
    res.status(201).json(session(customer));
  } catch (err) { next(err); }
}

async function login(req, res, next) {
  try {
    const email = normEmail(req.body.email);
    const password = String(req.body.password || '');
    const ip = req.ip;

    const lock = await loginGuard.check(guardKey(email), ip);
    if (lock.locked) {
      res.set('Retry-After', String(lock.retryAfterSec));
      throw new ApiError(429, `Too many failed sign-in attempts. Please try again in ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`);
    }

    const customer = await customerRepository.findByEmail(email);
    const matches = await bcrypt.compare(password, (customer && customer.PasswordHash) || DUMMY_HASH);
    if (!customer || !customer.IsActive || !customer.PasswordHash || !matches) {
      await loginGuard.fail(guardKey(email), ip);
      if (customer && customer.IsActive && !customer.PasswordHash) {
        throw new ApiError(401, 'This account uses Google sign-in. Please use "Continue with Google".');
      }
      throw new ApiError(401, BAD_LOGIN);
    }
    await loginGuard.success(guardKey(email), ip);
    await customerRepository.updateLastLogin(customer.CustomerId);
    res.json(session(customer));
  } catch (err) { next(err); }
}

/** Google: signs in an existing account with the same (verified) email, or creates one. */
async function google(req, res, next) {
  try {
    const { email, fullName } = await unlockService.verifyGoogleCredential(req.body.credential);
    let customer = await customerRepository.findByEmail(email);
    if (customer) {
      if (!customer.IsActive) throw new ApiError(401, 'This account is no longer active.');
      if (!customer.GoogleLinked) await customerRepository.markGoogleLinked(customer.CustomerId);
      await customerRepository.updateLastLogin(customer.CustomerId);
    } else {
      try {
        customer = await customerRepository.create({ fullName: fullName.slice(0, 100), email, googleLinked: true });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        customer = await customerRepository.findByEmail(email);   // created by a parallel request
      }
    }
    res.json(session(customer));
  } catch (err) { next(err); }
}

async function me(req, res) {
  res.json({ customer: shape(req.customer) });
}

/** 200 when the signed-in customer's email is on the admin allow-list ("AdminEmails"), 403 otherwise. */
async function adminAccess(req, res, next) {
  try {
    if (!(await adminEmailRepository.isAdminEmail(req.customer.Email))) {
      throw new ApiError(403, 'This account does not have access to the admin console.');
    }
    res.json({ allowed: true });
  } catch (err) { next(err); }
}

/** Tells the sign-in page whether to show the Google button. */
function config(req, res) {
  res.json({ googleClientId: process.env.GOOGLE_CLIENT_ID || null });
}

module.exports = { register, login, google, me, adminAccess, config };
