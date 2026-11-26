const { query, NOW } = require('../config/db');

/** Writes one audit entry to "AuditLog". Deliberately never throws — audit
 * logging is a secondary concern to the actual admin mutation it's recording;
 * if this insert fails for any reason (a schema mismatch, a transient DB
 * issue), the admin's real action should still have succeeded and should
 * never be rolled back or reported as failed just because its audit trail
 * couldn't be written. Failures are logged server-side only, so they're
 * visible to an operator without ever surfacing to the admin UI. */
async function logAuditEntry(userId, actionType, details) {
  try {
    await query(
      `INSERT INTO "AuditLog" ("UserId", "ActionType", "Details", "CreatedAt")
       VALUES ($1, $2, $3, ${NOW})`,
      // null userId = a system/applicant event
      [userId ?? null, actionType, details || null]
    );
  } catch (err) {
    console.error('[audit] Failed to write audit log entry (this does not affect the action being logged):', err.message);
  }
}

/** Most recent audit entries, newest first, joined to Users for the display
 * username — mirrors the actor/action/details/timestamp shape the admin UI
 * already expects from its old in-memory array, so the frontend's rendering
 * logic needs minimal change, just a different data source. */
async function getRecentAuditLogs(limit = 50) {
  const result = await query(
    `SELECT a."AuditLogId", a."ActionType", a."Details", a."CreatedAt",
            COALESCE(u."Username", 'Applicant (system)') AS "Username"
     FROM "AuditLog" a
     LEFT JOIN "Users" u ON u."UserId" = a."UserId"
     ORDER BY a."CreatedAt" DESC
     LIMIT $1`,
    [limit]
  );
  return result.rows;
}

module.exports = { logAuditEntry, getRecentAuditLogs };
