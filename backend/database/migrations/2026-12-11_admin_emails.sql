-- =====================================================================================================================
-- Migration 2026-12-11 — admin allow-list
--
-- The admin console (/admin/) only opens for a signed-in website account whose email is listed here; everyone else is
-- redirected away. Emails are stored lower-cased. Add an admin with:
--
--   INSERT INTO "AdminEmails" ("Email") VALUES (lower('someone@example.com')) ON CONFLICT DO NOTHING;
--
-- The API also runs this file on first use (src/repositories/adminEmailRepository.js). One transaction; safe to re-run.
-- =====================================================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS "SchemaMigrations" (
  "Name" text NOT NULL,
  "AppliedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "PK_SchemaMigrations" PRIMARY KEY ("Name")
);
ALTER TABLE "SchemaMigrations" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "AdminEmails" (
  "Email" text NOT NULL,
  "CreatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "PK_AdminEmails" PRIMARY KEY ("Email"),
  CONSTRAINT "CK_AdminEmails_EmailLower" CHECK ("Email" = lower("Email"))
);
ALTER TABLE "AdminEmails" ENABLE ROW LEVEL SECURITY;

INSERT INTO "SchemaMigrations" ("Name") VALUES ('2026-12-11_admin_emails') ON CONFLICT DO NOTHING;

COMMIT;
