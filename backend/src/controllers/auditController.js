const auditRepository = require('../repositories/auditRepository');

async function listRecent(req, res, next) {
  try {
    // Capped at 200 regardless of what's requested — the Audit Log tab's own
    // largest realistic need — so a mistaken or malicious ?limit= value can't
    // force an unbounded table scan.
    const requested = Number(req.query.limit) || 50;
    const limit = Math.min(Math.max(requested, 1), 200);
    res.json(await auditRepository.getRecentAuditLogs(limit));
  } catch (err) {
    next(err);
  }
}

module.exports = { listRecent };
