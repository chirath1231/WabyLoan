-- =====================================================================================================================
-- Migration 2026-10-20 — Loan Categories admin (Step 1 cards) + admin-entered "Rates Effective Date"
--
-- For the Supabase database you ALREADY HAVE (created from the first WabyLoanDB_postgres.sql). It keeps every lead,
-- user, bank, product and audit row that is already there. Do NOT run the full WabyLoanDB_postgres.sql on that
-- database — that script is only for a brand-new, empty project.
--
-- Run it: Supabase -> SQL Editor -> New query -> paste this file -> Run.  (Or: npm run db:migrate)
-- One transaction: if any statement fails nothing is changed. Safe to run more than once.
--
-- What it does
--   1. MasterLoanCategories: adds Description, IconClass, FormProfile, IsSystem (+ their CHECK constraints).
--   2. Sets the six built-in categories to exactly what your local database has (name, card text, icon, form type,
--      built-in flag, Open / Coming Soon, visible, order). Pension, Business and Education are "Coming Soon" there.
--   3. Removes the retired "professional" category (and its bank term caps / translations) — only if no product
--      or lead uses it; otherwise it is just hidden.
--   4. Retires occupations armed_police_officer, lecturer_academic, business_owner_entrepreneur (soft delete:
--      IsDeleted = TRUE, so the rows and any lead history stay intact).
--   5. Deletes the two retired settings FeatureFlag_BusinessLoanEnabled / FeatureFlag_EducationLoanEnabled
--      (replaced by each category's own Open / Coming Soon switch).
--   6. Adds the Sinhala / Tamil card descriptions (never overwrites a translation already saved on Supabase).
-- RatesEffectiveDate needs no schema change (the column already exists); only the API's handling changed.
--
-- Steps 2-6 change DATA, so they run only the FIRST time this migration is applied (detected by the new columns not
-- existing yet, or by its row in "SchemaMigrations"). Running the file again later can therefore never undo category,
-- occupation or setting changes an admin has made on the live site since.
-- =====================================================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS "SchemaMigrations" (
  "Name" text NOT NULL,
  "AppliedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "PK_SchemaMigrations" PRIMARY KEY ("Name")
);
ALTER TABLE "SchemaMigrations" ENABLE ROW LEVEL SECURITY;

CREATE TEMP TABLE "_mig_20261020" ON COMMIT DROP AS
SELECT (EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'MasterLoanCategories' AND column_name = 'IsSystem')
        OR EXISTS (SELECT 1 FROM "SchemaMigrations" WHERE "Name" = '2026-10-20_loan_categories')) AS already_applied;

-- 1. New columns ----------------------------------------------------------------------------------------------------
ALTER TABLE "MasterLoanCategories"
  ADD COLUMN IF NOT EXISTS "Description" citext CHECK (char_length("Description") <= 500),
  ADD COLUMN IF NOT EXISTS "IconClass"   citext CHECK (char_length("IconClass") <= 60),
  ADD COLUMN IF NOT EXISTS "FormProfile" citext NOT NULL DEFAULT 'standard' CHECK (char_length("FormProfile") <= 20),
  ADD COLUMN IF NOT EXISTS "IsSystem"    boolean NOT NULL DEFAULT false;

-- 3 (first, so it frees its SortOrder). Retired "professional" category ---------------------------------------------
DO $$
DECLARE cat_id integer;
BEGIN
  IF (SELECT already_applied FROM "_mig_20261020") THEN
    RAISE NOTICE '2026-10-20 data steps already applied earlier -- skipped (live admin changes are kept)';
    RETURN;
  END IF;
  SELECT "LoanCategoryId" INTO cat_id FROM "MasterLoanCategories" WHERE "Code" = 'professional';
  IF cat_id IS NULL THEN
    RAISE NOTICE 'professional category: already gone';
  ELSIF EXISTS (SELECT 1 FROM "LoanProducts" WHERE "LoanCategoryId" = cat_id)
     OR EXISTS (SELECT 1 FROM "Leads" WHERE "LoanCategoryId" = cat_id) THEN
    UPDATE "MasterLoanCategories" SET "IsActive" = FALSE, "IsEnabled" = FALSE, "IsSystem" = FALSE, "SortOrder" = 99,
           "UpdatedAt" = (now() AT TIME ZONE 'Asia/Colombo'), "UpdatedBy" = 'migration_2026_10_20'
     WHERE "LoanCategoryId" = cat_id;
    RAISE NOTICE 'professional category: still used by products/leads, so it was HIDDEN instead of deleted';
  ELSE
    DELETE FROM "BankMaxTermsByCategory" WHERE "LoanCategoryId" = cat_id;
    DELETE FROM "EntityTranslations" WHERE "EntityType" = 'loan_category' AND "EntityKey" = 'professional';
    DELETE FROM "MasterLoanCategories" WHERE "LoanCategoryId" = cat_id;
    RAISE NOTICE 'professional category: deleted';
  END IF;
END $$;

-- 2. Built-in categories, exactly as in the local database -----------------------------------------------------------
INSERT INTO "MasterLoanCategories"
       ("Code", "Label", "Description", "IconClass", "FormProfile", "IsSystem", "IsEnabled", "IsActive", "SortOrder", "CreatedBy")
SELECT v.code, v.label, v.description, v.icon, v.profile, v.is_system, v.is_enabled, v.is_active, v.sort_order, 'migration_2026_10_20'
FROM (VALUES
('personal', 'Personal Loan', 'For medical, wedding, or urgent cash needs. Doctors, Engineers & other eligible professions automatically see a discounted scheme too.', 'fa-wallet', 'standard', true, true, true, 1),
    ('housing', 'Housing Loan', 'To buy land, build, or renovate.', 'fa-house', 'housing', true, true, true, 2),
    ('vehicle', 'Vehicle Leasing', 'For cars, vans, or bikes.', 'fa-car', 'vehicle', true, true, true, 3),
    ('pension', 'Pension Loan', 'For retirees borrowing against a pension income.', 'fa-hand-holding-heart', 'pension', true, false, true, 4),
    ('business', 'Business Loan', 'For stock, equipment, or growing your business.', 'fa-briefcase', 'business', true, false, true, 5),
    ('education', 'Education Loan', 'For local or overseas tuition, and other study costs.', 'fa-graduation-cap', 'standard', true, false, true, 6)
) AS v(code, label, description, icon, profile, is_system, is_enabled, is_active, sort_order)
WHERE NOT (SELECT already_applied FROM "_mig_20261020")
ON CONFLICT ("Code") DO UPDATE SET
  "Label" = EXCLUDED."Label", "Description" = EXCLUDED."Description", "IconClass" = EXCLUDED."IconClass",
  "FormProfile" = EXCLUDED."FormProfile", "IsSystem" = EXCLUDED."IsSystem", "IsEnabled" = EXCLUDED."IsEnabled",
  "IsActive" = EXCLUDED."IsActive", "SortOrder" = EXCLUDED."SortOrder",
  "UpdatedAt" = (now() AT TIME ZONE 'Asia/Colombo'), "UpdatedBy" = 'migration_2026_10_20';

-- Named CHECK constraints (added after the data above, so existing rows already satisfy them)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CK_MasterLoanCategories_FormProfile') THEN
    ALTER TABLE "MasterLoanCategories" ADD CONSTRAINT "CK_MasterLoanCategories_FormProfile"
      CHECK (("FormProfile"='business' OR "FormProfile"='pension' OR "FormProfile"='vehicle' OR "FormProfile"='housing' OR "FormProfile"='standard'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CK_MasterLoanCategories_IconClass') THEN
    ALTER TABLE "MasterLoanCategories" ADD CONSTRAINT "CK_MasterLoanCategories_IconClass"
      CHECK (("IconClass" IS NULL OR "IconClass" like 'fa-%' AND "IconClass"::text !~* '[^a-z0-9-]'));
  END IF;
END $$;

-- 4. Retired occupations (soft delete) -------------------------------------------------------------------------------
UPDATE "MasterOccupations"
   SET "IsDeleted" = TRUE, "IsActive" = FALSE,
       "UpdatedAt" = (now() AT TIME ZONE 'Asia/Colombo'), "UpdatedBy" = 'migration_2026_10_20'
 WHERE "Code" IN ('armed_police_officer', 'lecturer_academic', 'business_owner_entrepreneur') AND "IsDeleted" = FALSE
   AND NOT (SELECT already_applied FROM "_mig_20261020");

-- 5. Retired settings ------------------------------------------------------------------------------------------------
DELETE FROM "SystemSettings" WHERE "SettingKey" IN ('FeatureFlag_BusinessLoanEnabled', 'FeatureFlag_EducationLoanEnabled')
   AND NOT (SELECT already_applied FROM "_mig_20261020");

-- 6. Sinhala / Tamil card descriptions -------------------------------------------------------------------------------
INSERT INTO "EntityTranslations" ("EntityType", "EntityKey", "FieldName", "LangCode", "Translation", "SourceHash", "UpdatedBy")
SELECT v.t, v.k, v.f, v.l, v.txt, v.h, 'migration_2026_10_20'
FROM (VALUES
('loan_category', 'business', 'description', 'si', 'තොග, උපකරණ හෝ ඔබේ ව්‍යාපාරය වර්ධනය කිරීම සඳහා.', '2e3628c9ccc7a26d'),
    ('loan_category', 'business', 'description', 'ta', 'சரக்கு, உபகரணங்கள் அல்லது உங்கள் வணிகத்தை வளர்க்க.', '2e3628c9ccc7a26d'),
    ('loan_category', 'education', 'description', 'si', 'දේශීය හෝ විදේශීය අධ්‍යාපන ගාස්තු සහ වෙනත් අධ්‍යයන වියදම් සඳහා.', '4f110252606bd2d1'),
    ('loan_category', 'education', 'description', 'ta', 'உள்நாட்டு அல்லது வெளிநாட்டுக் கல்விக் கட்டணங்களுக்கும் பிற படிப்புச் செலவுகளுக்கும்.', '4f110252606bd2d1'),
    ('loan_category', 'housing', 'description', 'si', 'ඉඩමක් මිලදී ගැනීමට, ගොඩනැගීමට හෝ අලුත්වැඩියා කිරීමට.', '66230d33900cba08'),
    ('loan_category', 'housing', 'description', 'ta', 'நிலம் வாங்க, கட்ட அல்லது புதுப்பிக்க.', '66230d33900cba08'),
    ('loan_category', 'pension', 'description', 'si', 'විශ්‍රාම වැටුප් ආදායමට එරෙහිව ණය ගන්නා විශ්‍රාමිකයන් සඳහා.', '10c8dd5896fa8e07'),
    ('loan_category', 'pension', 'description', 'ta', 'ஓய்வூதிய வருமானத்தின் அடிப்படையில் கடன் பெறும் ஓய்வு பெற்றவர்களுக்கு.', '10c8dd5896fa8e07'),
    ('loan_category', 'personal', 'description', 'si', 'වෛද්‍ය, විවාහ හෝ හදිසි මුදල් අවශ්‍යතා සඳහා. වෛද්‍යවරුන්, ඉංජිනේරුවන් සහ වෙනත් සුදුසුකම් ලත් වෘත්තීයවේදීන්ට වට්ටම් යෝජනා ක්‍රමයක්ද ස්වයංක්‍රීයව පෙන්වයි.', '0a6fcfbffa4bc655'),
    ('loan_category', 'personal', 'description', 'ta', 'மருத்துவம், திருமணம் அல்லது அவசரப் பணத் தேவைகளுக்கு. மருத்துவர்கள், பொறியாளர்கள் மற்றும் தகுதியுள்ள பிற தொழில்முறையாளர்களுக்கு தள்ளுபடித் திட்டமும் தானாகவே காண்பிக்கப்படும்.', '0a6fcfbffa4bc655'),
    ('loan_category', 'vehicle', 'description', 'si', 'කාර්, වෑන් හෝ යතුරුපැදි සඳහා.', '7c12f8e35b01d05d'),
    ('loan_category', 'vehicle', 'description', 'ta', 'கார்கள், வேன்கள் அல்லது மோட்டார் சைக்கிள்களுக்கு.', '7c12f8e35b01d05d')
) AS v(t, k, f, l, txt, h)
WHERE EXISTS (SELECT 1 FROM "MasterLoanCategories" c WHERE c."Code" = v.k)
  AND NOT (SELECT already_applied FROM "_mig_20261020")
ON CONFLICT ON CONSTRAINT "UQ_EntityTranslations" DO NOTHING;

INSERT INTO "SchemaMigrations" ("Name") VALUES ('2026-10-20_loan_categories') ON CONFLICT DO NOTHING;

COMMIT;

-- Check: SELECT "Code", "FormProfile", "IconClass", "IsSystem", "IsEnabled", "IsActive", "SortOrder"
--        FROM "MasterLoanCategories" ORDER BY "SortOrder";
