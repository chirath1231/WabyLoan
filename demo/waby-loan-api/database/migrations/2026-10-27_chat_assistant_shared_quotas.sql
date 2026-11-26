-- =====================================================================================================================
-- Migration 2026-10-27 — AI chat assistant settings + shared rate-limit counters
--
-- For the Supabase database you ALREADY HAVE. Keeps every existing row. Run it BEFORE pushing the new code:
--   Supabase -> SQL Editor -> New query -> paste this file -> Run      (or: npm run db:migrate)
-- One transaction; safe to run more than once (it only adds what is missing).
--
--   1. "RateLimitCounters" (PostgreSQL only): the chat and payslip-OCR daily caps and the admin login lockout are counted
--      here so they hold across ALL Vercel instances (in memory, each instance would count separately).
--   2. Three new settings, with the values from your local database:
--        FeatureFlag_ChatAssistantEnabled = 1   (assistant ON — set 0 to hide it and stop all model calls)
--        ChatDailyCap = 0                       (0 = use the CHAT_DAILY_CAP environment default, 300)
--        OfficialWhatsAppNumber = ''            (empty = no "Chat on WhatsApp" button)
--      A setting that already exists on Supabase is left exactly as it is.
-- No other table changed shape in this release.
-- =====================================================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS "SchemaMigrations" (
  "Name" text NOT NULL,
  "AppliedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "PK_SchemaMigrations" PRIMARY KEY ("Name")
);
ALTER TABLE "SchemaMigrations" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "RateLimitCounters" (
  "Key" text NOT NULL,
  "Count" integer NOT NULL DEFAULT 0,
  "ExpiresAt" timestamptz NOT NULL,
  CONSTRAINT "PK_RateLimitCounters" PRIMARY KEY ("Key")
);
CREATE INDEX IF NOT EXISTS "IX_RateLimitCounters_ExpiresAt" ON "RateLimitCounters" ("ExpiresAt");
ALTER TABLE "RateLimitCounters" ENABLE ROW LEVEL SECURITY;   -- not readable through Supabase's public Data API

INSERT INTO "SystemSettings" ("SettingKey", "SettingValue", "DataType", "Description", "CreatedBy")
VALUES
  ('ChatDailyCap', '0', 'int', 'Maximum assistant answers that use the AI model per day, for the whole site (answers from the built-in knowledge pack are free and not counted). 0 = server default.', 'migration_2026_10_27'),
  ('FeatureFlag_ChatAssistantEnabled', '1', 'bit', 'Show the in-app AI assistant (chat widget) to applicants. Turn off to hide it and stop all model calls instantly.', 'migration_2026_10_27'),
  ('OfficialWhatsAppNumber', '', 'string', 'Official Waby Loan WhatsApp number in +94XXXXXXXXX form. Used by the assistant''s "Chat on WhatsApp" button. Leave empty to hide it.', 'migration_2026_10_27')
ON CONFLICT ("SettingKey") DO NOTHING;

INSERT INTO "SchemaMigrations" ("Name") VALUES ('2026-10-27_chat_assistant_shared_quotas') ON CONFLICT DO NOTHING;

COMMIT;

-- Check: SELECT "SettingKey", "SettingValue" FROM "SystemSettings" ORDER BY 1;
