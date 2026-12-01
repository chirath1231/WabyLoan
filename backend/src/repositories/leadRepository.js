const { query, withTransaction, NOW } = require('../config/db');
const { ApiError } = require('../middleware/errorHandler');

// Written against the REAL "Leads" DDL:
// LeadStatusId is NOT NULL (FK to MasterLeadStatuses), IsDeleted exists,
// PreferredBankId/LoanCategoryId are normalized FKs, and ConsentAt/
// ConsentTextVersion/VerifiedVia were added by Add_lead_unlock_columns.sql.
//
// Single table. At unlock this file stores ONLY: contact details (FullName, Phone, Email),
// the profile CONTEXT (LoanCategoryId, SectorId, OccupationId), and the bookkeeping the table
// requires (LeadId, status, timestamps, soft-delete flag) plus a consent record. It never
// reads, calculates or stores income or any other financial profile figure -- NetMonthlySalary
// included. Later applicant actions additionally record the selected-offer snapshot (bank,
// product, and that offer's rate/EMI/amount/term).

/** A returning applicant (same normalized phone, or same Google email) should
 * update their existing lead rather than create another row. Most recent first,
 * soft-deleted rows excluded -- matching the IsDeleted convention used
 * everywhere else in this app. */
async function findLeadByPhone(phone) {
  const r = await query(
    `SELECT "LeadId", "FullName", "Phone", "Email" FROM "Leads"
     WHERE "Phone" = $1 AND "IsDeleted" = FALSE ORDER BY "LeadId" DESC LIMIT 1`,
    [phone]
  );
  return r.rows[0] || null;
}

async function findLeadByEmail(email) {
  const r = await query(
    `SELECT "LeadId", "FullName", "Phone", "Email" FROM "Leads"
     WHERE "Email" = $1 AND "IsDeleted" = FALSE ORDER BY "LeadId" DESC LIMIT 1`,
    [email]
  );
  return r.rows[0] || null;
}

async function getLeadById(leadId) {
  const r = await query(
    `SELECT "LeadId", "FullName", "Phone", "Email" FROM "Leads" WHERE "LeadId" = $1 AND "IsDeleted" = FALSE`,
    [leadId]
  );
  return r.rows[0] || null;
}

/** New verified lead: contact + consent record only, no offer yet. LeadStatusId
 * is resolved from MasterLeadStatuses. SourceTrigger 'unlock' marks a lead that
 * unlocked offers but hasn't yet chosen one. */
async function createVerifiedLead({ fullName, phone, email, verifiedVia, consentTextVersion }) {
  const r = await query(
    `INSERT INTO "Leads" ("FullName", "Phone", "Email", "LeadStatusId", "SourcePage", "SourceTrigger", "VerifiedVia",
                          "ConsentAt", "ConsentTextVersion", "CreatedAt", "IsDeleted")
     VALUES ($1, $2, $3,
       (SELECT "LeadStatusId" FROM "MasterLeadStatuses" WHERE "Code" = 'New'),
       'step5_unlock', 'unlock', $4,
       CASE WHEN $5::text IS NULL THEN NULL ELSE ${NOW} END, $5::text,
       ${NOW}, FALSE)
     RETURNING "LeadId"`,
    // null/undefined = the client collected no consent. Then BOTH consent columns stay NULL: a
    // timestamp with no wording (or a wording the applicant never saw) would be a consent record
    // the applicant did not give.
    [fullName, phone || null, email || null, verifiedVia, consentTextVersion || null]
  );
  return r.rows[0].LeadId;
}

/** Returning applicant: refresh contact details and record the NEW consent
 * (a fresh ConsentAt -- they agreed again). Status, notes, assignment and any
 * previously recorded offer are left alone: an admin who already marked this
 * lead 'Contacted' must not see it silently reset to 'New' because the person
 * came back. Blank incoming values never overwrite stored ones. */
async function updateVerifiedLead(leadId, { fullName, phone, email, verifiedVia, consentTextVersion }) {
  await query(
    `UPDATE "Leads" SET
       "FullName" = COALESCE($2, "FullName"),
       "Phone" = COALESCE($3, "Phone"),
       "Email" = COALESCE($4, "Email"),
       "VerifiedVia" = $5,
       -- Consent is only touched when this unlock actually collected some. An applicant who
       -- ticked the box on an earlier visit and returns now (no checkbox) keeps that record
       -- intact instead of having it overwritten with NULL, or re-stamped as if re-given.
       "ConsentAt" = CASE WHEN $6::text IS NULL THEN "ConsentAt" ELSE ${NOW} END,
       "ConsentTextVersion" = COALESCE($6::text, "ConsentTextVersion"),
       "UpdatedAt" = ${NOW},
       "UpdatedBy" = 'applicant'
     WHERE "LeadId" = $1`,
    [leadId, fullName || null, phone || null, email || null, verifiedVia, consentTextVersion || null]
  );
}

/** The offer-snapshot columns shared by setLeadOffer / recordReportEmail / recordReportDownload.
 * Placeholders $2..$10 are always, in order: bankName, loanCategoryCode, selectedProductId,
 * productName, rateSnapshot, estimatedEmiSnapshot, requestedAmount, requestedTermYears. ($1 = leadId) */
const OFFER_SNAPSHOT_SET = `
  "PreferredBankId" = COALESCE((SELECT "BankId" FROM "Banks" WHERE "Name" = $2::citext LIMIT 1), "PreferredBankId"),
  "LoanCategoryId" = COALESCE((SELECT "LoanCategoryId" FROM "MasterLoanCategories" WHERE "Code" = $3::citext), "LoanCategoryId"),
  "SelectedProductId" = $4::int,
  "ProductName" = $5::text,
  "RateSnapshot" = $6::numeric,
  "EstimatedEmiSnapshot" = $7::numeric,
  "RequestedAmount" = $8::numeric,
  "RequestedTermYears" = $9::int,
  "SourcePage" = 'step5'`;

const offerParams = (leadId, o, loanCategory) => [
  leadId,
  o.bankName || null,
  loanCategory || null,
  o.productId ?? null,
  o.productName || null,
  o.rate ?? null,
  o.emi ?? null,
  o.maxLoan ?? null,
  o.termYears ?? null,
];

/** Records the offer the applicant asked a callback for, ON THE EXISTING LEAD.
 * Last request wins -- by the single-table decision there's no history table,
 * so a second callback request overwrites the first offer's snapshot. Bank and
 * loan category are resolved to their FKs the same proven way as before; only
 * non-profile, non-financial fields are written. */
async function setLeadOffer(leadId, o) {
  await query(
    `UPDATE "Leads" SET ${OFFER_SNAPSHOT_SET},
       "SourceTrigger" = $10,
       "UpdatedAt" = ${NOW},
       "UpdatedBy" = 'applicant'
     WHERE "LeadId" = $1`,
    [...offerParams(leadId, o, o.loanCategory), o.sourceTrigger || null]
  );
}

/** "Talk to a consultant" -- the existing soft-lead feature (a callback request
 * before choosing any bank). Now goes through the verified unlock like every
 * other lead, so it just flags the existing lead rather than creating one from
 * an unverified name+phone. Deliberately leaves any previously recorded offer
 * snapshot alone. */
async function markConsultantRequest(leadId) {
  await query(
    `UPDATE "Leads" SET "SourcePage" = 'step5', "SourceTrigger" = 'consultant_request', "UpdatedAt" = ${NOW}, "UpdatedBy" = 'applicant'
     WHERE "LeadId" = $1 AND "IsDeleted" = FALSE`,
    [leadId]
  );
}

/** "Email me the report": records the address the applicant confirmed, and the
 * offer they asked the report for (bank, product, rate/EMI/amount/term snapshot).
 *
 * The email ALWAYS updates -- the applicant sees it pre-filled and may correct it,
 * and it's their own lead (the unlock token proves that). Previously a lead's
 * email could only be filled if empty and never changed; that anti-redirect rule
 * is intentionally relaxed here, and the real-SMTP path stays rate-limited.
 *
 * The OFFER snapshot is deliberately NOT last-write-wins. If the applicant has
 * already asked for a callback on a specific bank (apply_modal / apply_card), a
 * report email for some other bank must not overwrite it -- otherwise the admin
 * would phone them about the wrong bank, losing the strongest signal on the lead.
 * A consultant_request is kept as the trigger but the bank/offer may still be
 * filled in, since that request named no bank. Returns { offerRecorded } so the
 * caller can tell which happened.
 *
 * Both UPDATEs run in one transaction (they were one multi-statement batch on SQL Server). */
async function recordReportEmail(leadId, { email, offer, loanCategory }) {
  const updated = await withTransaction(async (client) => {
    await client.query(
      `UPDATE "Leads" SET "Email" = $2, "UpdatedAt" = ${NOW}, "UpdatedBy" = 'applicant'
       WHERE "LeadId" = $1 AND "IsDeleted" = FALSE`,
      [leadId, email]
    );
    const r = await client.query(
      `UPDATE "Leads" SET ${OFFER_SNAPSHOT_SET},
         "SourceTrigger" = CASE WHEN "SourceTrigger" = 'consultant_request' THEN "SourceTrigger" ELSE 'report_email' END,
         "UpdatedAt" = ${NOW},
         "UpdatedBy" = 'applicant'
       WHERE "LeadId" = $1 AND "IsDeleted" = FALSE
         AND ("SourceTrigger" IS NULL OR "SourceTrigger" NOT IN ('apply_modal', 'apply_card'))`,
      offerParams(leadId, offer, loanCategory)
    );
    return r.rowCount;
  });
  return { offerRecorded: (updated || 0) > 0 };
}

/** "Download PDF": records the offer the applicant downloaded a report for, exactly as
 * "Email me the report" does (bank -> PreferredBankId, product, rate/EMI/amount/term snapshot), but
 * touches NO contact detail. Same protections as recordReportEmail: it never overwrites an offer
 * the applicant explicitly requested a callback on (apply_modal / apply_card), and it keeps a
 * consultant_request marker. Returns { offerRecorded }. */
async function recordReportDownload(leadId, { offer, loanCategory }) {
  const result = await query(
    `UPDATE "Leads" SET ${OFFER_SNAPSHOT_SET},
       "SourceTrigger" = CASE WHEN "SourceTrigger" = 'consultant_request' THEN "SourceTrigger" ELSE 'report_download' END,
       "UpdatedAt" = ${NOW},
       "UpdatedBy" = 'applicant'
     WHERE "LeadId" = $1 AND "IsDeleted" = FALSE
       AND ("SourceTrigger" IS NULL OR "SourceTrigger" NOT IN ('apply_modal', 'apply_card'))`,
    offerParams(leadId, offer, loanCategory)
  );
  return { offerRecorded: (result.rowCount || 0) > 0 };
}

/** Saves the applicant's profile CONTEXT onto their lead: loan type, sector, occupation --
 * and nothing else. Every value is optional and COALESCEd, so a missing field never erases
 * one already stored. Categories are resolved to their FKs by code (an unknown code resolves
 * to NULL and is simply not written) -- the same proven pattern as bank and loan category
 * elsewhere in this file.
 *
 * Deliberately NO income or amount columns: not NetMonthlySalary, not RequestedAmount, not
 * RequestedTermYears. (RequestedAmount/RequestedTermYears are still written by an OFFER
 * snapshot -- the figures of a specific bank offer the applicant acted on -- but never from
 * the profile.) */
async function setLeadProfile(leadId, p) {
  const values = [leadId, p.loanCategory || null, p.sector || null, p.occupation || null];
  const row = await withTransaction(async (client) => {
    await client.query(
      `UPDATE "Leads" SET
         "LoanCategoryId" = COALESCE((SELECT "LoanCategoryId" FROM "MasterLoanCategories" WHERE "Code" = $2::citext), "LoanCategoryId"),
         "SectorId" = COALESCE((SELECT "SectorId" FROM "MasterSectors" WHERE "Code" = $3::citext), "SectorId"),
         "OccupationId" = COALESCE((SELECT "OccupationId" FROM "MasterOccupations" WHERE "Code" = $4::citext), "OccupationId"),
         "UpdatedAt" = ${NOW},
         "UpdatedBy" = 'applicant'
       WHERE "LeadId" = $1 AND "IsDeleted" = FALSE`,
      values
    );
    // Read-back, independent of what the lead already holds: did each submitted code
    // actually match a master row? The UPDATE above COALESCEs, so a code that matches
    // nothing silently KEEPS the old value and the request still succeeds -- the admin
    // would just see an incomplete profile with no error anywhere.
    const r = await client.query(
      `SELECT
         (SELECT "LoanCategoryId" FROM "MasterLoanCategories" WHERE "Code" = $1::citext) AS "loanCategoryId",
         (SELECT "SectorId" FROM "MasterSectors" WHERE "Code" = $2::citext) AS "sectorId",
         (SELECT "OccupationId" FROM "MasterOccupations" WHERE "Code" = $3::citext) AS "occupationId"`,
      values.slice(1)
    );
    return r.rows[0] || null;
  });
  const unresolved = [];
  if (row) {
    if (p.loanCategory && row.loanCategoryId == null) unresolved.push(`loanCategory='${p.loanCategory}'`);
    if (p.sector && row.sectorId == null) unresolved.push(`sector='${p.sector}'`);
    if (p.occupation && row.occupationId == null) unresolved.push(`occupation='${p.occupation}'`);
  }
  return { unresolved };
}


/** Admin list -- newest first, soft-deleted excluded. Resolves FKs back to the
 * display names the admin table reads, including the applicant's profile. */
async function getRecentLeads(limit = 100) {
  const result = await query(
    `SELECT
       l."LeadId", l."FullName", l."Phone", l."Email",
       b."Name" AS "PreferredBankName", lc."Code" AS "LoanCategory",
       sec."Code" AS "Sector", occ."Code" AS "Occupation",
       l."SelectedProductId", l."ProductName", l."RateSnapshot", l."EstimatedEmiSnapshot",
       l."RequestedAmount", l."RequestedTermYears", l."SourceTrigger", l."SourcePage",
       l."VerifiedVia", l."ConsentAt",
       ls."Code" AS "Status", ls."Label" AS "StatusLabel", l."LeadStatusId", l."Notes", l."CreatedAt", l."UpdatedAt", l."UpdatedBy",
       l."AssignedToUserId", u."Username" AS "AssignedToUsername"
     FROM "Leads" l
     LEFT JOIN "Banks" b ON b."BankId" = l."PreferredBankId"
     LEFT JOIN "MasterLoanCategories" lc ON lc."LoanCategoryId" = l."LoanCategoryId"
     LEFT JOIN "MasterSectors" sec ON sec."SectorId" = l."SectorId"
     LEFT JOIN "MasterOccupations" occ ON occ."OccupationId" = l."OccupationId"
     LEFT JOIN "MasterLeadStatuses" ls ON ls."LeadStatusId" = l."LeadStatusId"
     LEFT JOIN "Users" u ON u."UserId" = l."AssignedToUserId"
     WHERE l."IsDeleted" = FALSE
     ORDER BY l."CreatedAt" DESC
     LIMIT $1`,
    [limit]
  );
  return result.rows;
}

/** Active lead statuses straight from MasterLeadStatuses -- the admin dropdown is built from
 * this, so the page can never offer a status the table doesn't have. */
async function listLeadStatuses() {
  const r = await query(`
    SELECT "LeadStatusId", "Code", "Label" FROM "MasterLeadStatuses" WHERE "IsActive" = TRUE ORDER BY "SortOrder", "LeadStatusId"`);
  return r.rows;
}

/** Accepts the status as a LeadStatusId, Code or Label (case-insensitive -- Code/Label are citext).
 * An unresolvable status is a 400, NOT a silent no-op: the old COALESCE(subselect, LeadStatusId)
 * quietly kept the old status while Notes still saved, which is exactly the "status stuck" bug. */
async function updateLeadStatus(leadId, { status, notes, assignedToUserId }, updatedBy) {
  let statusId = null;
  if (status !== undefined && status !== null && String(status).trim() !== '') {
    const key = String(status).trim();
    const asId = /^\d+$/.test(key) ? Number(key) : null;
    const found = await query(
      `SELECT "LeadStatusId" FROM "MasterLeadStatuses"
       WHERE "IsActive" = TRUE AND ("LeadStatusId" = $2::int OR "Code" = $1::citext OR "Label" = $1::citext)
       LIMIT 1`,
      [key, asId]
    );
    if (!found.rows.length) throw new ApiError(400, `Unknown lead status "${key}".`);
    statusId = found.rows[0].LeadStatusId;
  }
  const result = await query(
    `UPDATE "Leads" SET
       "LeadStatusId" = COALESCE($2::int, "LeadStatusId"),
       "Notes" = COALESCE($3::text, "Notes"),
       "AssignedToUserId" = COALESCE($4::int, "AssignedToUserId"),
       "UpdatedAt" = ${NOW},
       "UpdatedBy" = $5
     WHERE "LeadId" = $1 AND "IsDeleted" = FALSE`,
    [leadId, statusId, notes ?? null, assignedToUserId ?? null, updatedBy]
  );
  if (!result.rowCount) throw new ApiError(404, 'Lead not found.');
  return { statusId };
}

module.exports = {
  recordReportDownload,
  findLeadByPhone, findLeadByEmail, getLeadById,
  createVerifiedLead, updateVerifiedLead, setLeadOffer, markConsultantRequest, recordReportEmail, setLeadProfile,
  getRecentLeads, updateLeadStatus, listLeadStatuses,
};
