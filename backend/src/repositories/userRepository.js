const { query, params, NOW } = require('../config/db');

const USER_COLUMNS = `
  u."UserId", u."Username", u."Email", r."Code" AS "Role", u."IsActive", u."LastLoginAt", u."CreatedAt"
`;

async function findByUsername(username) {
  const result = await query(
    `SELECT u."UserId", u."Username", u."Email", u."PasswordHash", r."Code" AS "Role", u."IsActive"
     FROM "Users" u
     JOIN "MasterRoles" r ON r."RoleId" = u."RoleId"
     WHERE u."Username" = $1 AND u."IsDeleted" = FALSE`,
    [username]
  );
  return result.rows[0] || null;
}

/** Every non-deleted account, for the Admin Console "Users" tab. Never selects PasswordHash. */
async function listUsers() {
  const result = await query(`
    SELECT ${USER_COLUMNS}
    FROM "Users" u
    JOIN "MasterRoles" r ON r."RoleId" = u."RoleId"
    WHERE u."IsDeleted" = FALSE
    ORDER BY u."Username"
  `);
  return result.rows;
}

async function findById(userId) {
  const result = await query(
    `SELECT ${USER_COLUMNS}
     FROM "Users" u
     JOIN "MasterRoles" r ON r."RoleId" = u."RoleId"
     WHERE u."UserId" = $1 AND u."IsDeleted" = FALSE`,
    [userId]
  );
  return result.rows[0] || null;
}

/** How many ACTIVE admins exist, optionally ignoring one user (used to refuse removing the last one). */
async function countActiveAdmins(excludeUserId = null) {
  const result = await query(
    `SELECT COUNT(*) AS n
     FROM "Users" u
     JOIN "MasterRoles" r ON r."RoleId" = u."RoleId"
     WHERE u."IsDeleted" = FALSE AND u."IsActive" = TRUE AND r."Code" = 'admin'
       AND ($1::int IS NULL OR u."UserId" <> $1::int)`,
    [excludeUserId]
  );
  return result.rows[0].n;
}

async function createUser({ username, email, passwordHash, roleCode, createdBy }) {
  const result = await query(
    `INSERT INTO "Users" ("Username", "Email", "PasswordHash", "RoleId", "CreatedBy")
     VALUES ($1, $2, $3, (SELECT "RoleId" FROM "MasterRoles" WHERE "Code" = $4), $5)
     RETURNING "UserId"`,
    [username, email, passwordHash, roleCode || 'viewer', createdBy || username]
  );
  return result.rows[0].UserId;
}

/** Partial update: only the fields present in `changes` ({roleCode, isActive, passwordHash}) are touched. */
async function updateUser(userId, changes, updatedBy) {
  const p = params();
  const sets = [];
  if (changes.roleCode !== undefined) {
    sets.push(`"RoleId" = (SELECT "RoleId" FROM "MasterRoles" WHERE "Code" = ${p.add(changes.roleCode)})`);
  }
  if (changes.isActive !== undefined) {
    sets.push(`"IsActive" = ${p.add(!!changes.isActive)}`);
  }
  if (changes.passwordHash !== undefined) {
    sets.push(`"PasswordHash" = ${p.add(changes.passwordHash)}`);
  }
  if (!sets.length) return;
  await query(
    `UPDATE "Users" SET ${sets.join(', ')}, "UpdatedAt" = ${NOW}, "UpdatedBy" = ${p.add(updatedBy || null)}
     WHERE "UserId" = ${p.add(userId)} AND "IsDeleted" = FALSE`,
    p.values
  );
}

async function updateLastLogin(userId) {
  await query(`UPDATE "Users" SET "LastLoginAt" = ${NOW} WHERE "UserId" = $1`, [userId]);
}

module.exports = { findByUsername, listUsers, findById, countActiveAdmins, createUser, updateUser, updateLastLogin };
