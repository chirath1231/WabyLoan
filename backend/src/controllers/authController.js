const bcrypt = require('bcryptjs');
const { isUniqueViolation } = require('../config/db');
const jwt = require('jsonwebtoken');
const userRepository = require('../repositories/userRepository');
const { ApiError } = require('../middleware/errorHandler');

const { guard: loginGuard } = require('../middleware/loginGuard');

// Compared against when the username does not exist (or the account is inactive), so every failed attempt costs the same
// bcrypt time and the response time cannot be used to find out which usernames are real. Cost 12 matches the stored hashes.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

/** Same message for every failure: unknown user, inactive account and wrong password are indistinguishable to the caller. */
const BAD_LOGIN = 'Invalid username or password';

async function login(req, res, next) {
  try {
    // The admin console no longer has a username/password sign-in: access comes from the "AdminEmails" allow-list
    // through a Google sign-in on the website (POST /api/customers/admin-session). ADMIN_PASSWORD_LOGIN=true turns
    // this old route back on, e.g. as a break-glass way in if Google sign-in is unavailable.
    if (String(process.env.ADMIN_PASSWORD_LOGIN || '').toLowerCase() !== 'true') {
      throw new ApiError(410, 'Admin username/password sign-in is turned off. Sign in on the website with Google, then open /admin/.');
    }
    const username = (req.body.username || '').trim();
    const password = req.body.password || '';
    const ip = req.ip;

    // Locked out? Refused before touching the database or bcrypt. The lock applies to non-existent usernames too (failures are
    // recorded for them), so "locked" tells an attacker nothing about whether the account exists.
    const lock = await loginGuard.check(username, ip);   // await: the shared (PostgreSQL) guard is async
    if (lock.locked) {
      res.set('Retry-After', String(lock.retryAfterSec));
      console.warn(`[auth] Login refused -- "${username}" from ${ip} is locked for ${lock.retryAfterSec}s after repeated failures`);
      return next(new ApiError(429, `Too many failed sign-in attempts. Please try again in ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`));
    }

    const user = await userRepository.findByUsername(username);
    // Always run exactly one bcrypt comparison, against the real hash when there is one.
    const passwordMatches = await bcrypt.compare(password, user ? user.PasswordHash : DUMMY_HASH);
    if (!user || !user.IsActive || !passwordMatches) {
      await loginGuard.fail(username, ip);
      // Server-side only -- never sent to the client.
      console.warn(`[auth] Login failed for "${username}": ${!user ? 'no such user' : !user.IsActive ? 'account inactive' : 'password did not match the stored hash (if you just seeded this user by hand, check the hash was generated from this exact password -- see README)'}`);
      return next(new ApiError(401, BAD_LOGIN));
    }
    await loginGuard.success(username, ip);

    const token = jwt.sign(
      { userId: user.UserId, username: user.Username, role: user.Role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
    );
    await userRepository.updateLastLogin(user.UserId);

    res.json({ token, user: { userId: user.UserId, username: user.Username, role: user.Role } });
  } catch (err) {
    next(err);
  }
}

const auditRepository = require('../repositories/auditRepository');

const ROLES = ['admin', 'editor', 'viewer'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

const shape = (u) => ({
  userId: u.UserId, username: u.Username, email: u.Email, role: u.Role,
  isActive: !!u.IsActive, lastLoginAt: u.LastLoginAt || null, createdAt: u.CreatedAt || null,
});
const isDuplicateKey = (err) => isUniqueViolation(err); // PostgreSQL 23505 (was SQL Server 2627 / 2601)

/** Admin-only: every account in "Users" (never the password hash). */
async function listUsers(req, res, next) {
  try {
    res.json((await userRepository.listUsers()).map(shape));
  } catch (err) { next(err); }
}

/** Admin-only — creating additional admin/editor/viewer accounts. */
async function createUser(req, res, next) {
  try {
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim();
    const password = String(req.body.password || '');
    const role = req.body.role || 'viewer';
    if (username.length < 3) throw new ApiError(400, 'Username must be at least 3 characters.');
    if (!EMAIL_RE.test(email)) throw new ApiError(400, 'Enter a valid email address.');
    if (password.length < MIN_PASSWORD_LENGTH) throw new ApiError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (!ROLES.includes(role)) throw new ApiError(400, `Role must be one of: ${ROLES.join(', ')}`);
    const passwordHash = await bcrypt.hash(password, 12);
    let userId;
    try {
      userId = await userRepository.createUser({ username, email, passwordHash, roleCode: role, createdBy: req.user.username });
    } catch (err) {
      if (isDuplicateKey(err)) throw new ApiError(409, 'That username or email is already in use.');
      throw err;
    }
    auditRepository.logAuditEntry(req.user.userId, 'Created user', `${username} (${role})`);
    res.status(201).json({ userId });
  } catch (err) {
    next(err);
  }
}

/** Admin-only: change a user's role, active flag and/or reset their password.
 * Guards: you cannot demote or deactivate yourself, and the last active admin can never be removed. */
async function updateUser(req, res, next) {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId)) throw new ApiError(400, 'Invalid user id.');
    const target = await userRepository.findById(userId);
    if (!target) throw new ApiError(404, 'User not found.');

    const { role, isActive, password } = req.body;
    const changes = {};
    const notes = [];
    if (role !== undefined) {
      if (!ROLES.includes(role)) throw new ApiError(400, `Role must be one of: ${ROLES.join(', ')}`);
      if (role !== target.Role) { changes.roleCode = role; notes.push(`role ${target.Role} → ${role}`); }
    }
    if (isActive !== undefined) {
      if (typeof isActive !== 'boolean') throw new ApiError(400, 'isActive must be true or false.');
      if (isActive !== !!target.IsActive) { changes.isActive = isActive; notes.push(isActive ? 'activated' : 'deactivated'); }
    }
    if (password !== undefined) {
      if (String(password).length < MIN_PASSWORD_LENGTH) throw new ApiError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      changes.passwordHash = await bcrypt.hash(String(password), 12);
      notes.push('password reset');
    }

    const losesAdmin = target.Role === 'admin' && target.IsActive &&
      ((changes.roleCode && changes.roleCode !== 'admin') || changes.isActive === false);
    if (losesAdmin) {
      if (target.UserId === req.user.userId) throw new ApiError(409, 'You cannot demote or deactivate your own account.');
      if ((await userRepository.countActiveAdmins(target.UserId)) < 1) throw new ApiError(409, 'At least one active administrator must remain.');
    }

    if (Object.keys(changes).length) {
      await userRepository.updateUser(userId, changes, req.user.username);
      auditRepository.logAuditEntry(req.user.userId, 'Updated user', `${target.Username}: ${notes.join(', ')}`);
    }
    res.json(shape(await userRepository.findById(userId)));
  } catch (err) {
    next(err);
  }
}

module.exports = { login, createUser, listUsers, updateUser };
