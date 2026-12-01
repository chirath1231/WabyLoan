# Deploying Waby Loan to Supabase + Vercel

This project was migrated from Microsoft SQL Server to PostgreSQL. Follow the steps in order. It takes about 20 minutes.

**What you need:** the converted database script `WabyLoanDB_postgres.sql`, this project folder, a
[Supabase](https://supabase.com) account and a [Vercel](https://vercel.com) account.

---

## Step 1 — Create the Supabase project

1. Supabase dashboard → **New project**.
2. **Region:** pick the one closest to your users, for example *Asia-Pacific (Mumbai)* or *(Singapore)* for Sri Lanka.
3. **Database password:** generate a strong one and **save it**. You need it in Step 3.
4. Wait about 2 minutes until the project shows as ready.

## Step 2 — Create the tables and data

**Option A: SQL Editor (easiest)**

1. Left sidebar → **SQL Editor** → **New query**.
2. Open `WabyLoanDB_postgres.sql` in a text editor, select all, copy, and paste it into the editor.
3. Click **Run**. You should see *"Success. No rows returned"*.
4. Left sidebar → **Table Editor**: you should see 33 tables (`AuditLog` … `Users`).

The script runs as one transaction. If anything fails, nothing is created, and you can run it again.

**Option B: from your computer.** Use this if the editor complains that the script is too large, or times out.

```bash
# in the project folder, after Step 3 (.env with DATABASE_URL) and npm install:
copy ..\WabyLoanDB_postgres.sql .        # Windows  (macOS/Linux: cp ../WabyLoanDB_postgres.sql .)
npm run db:import
```

The import refuses to run twice, so you can't load the data on top of an existing copy by accident.

> Supabase may show a **"Security Advisor: RLS enabled, no policy"** notice. That is intentional. Row Level
> Security is switched on for every table with no policies, so the public Supabase Data API (`anon` key) can't
> read anything, not even the `Users` table. The Node API connects as the database owner and isn't affected.

## Step 3 — Get the connection string

1. Supabase dashboard → the **Connect** button at the top of the page.
2. Choose **Transaction pooler** (port **6543**). Do **not** use *Direct connection*: its host is IPv6-only and Vercel
   can't reach it.
3. Copy the URI and replace `[YOUR-PASSWORD]` with the password from Step 1:

   ```
   postgresql://postgres.abcdefghijklmnop:YOUR-PASSWORD@aws-0-ap-south-1.pooler.supabase.com:6543/postgres
   ```

   If the password contains `@ : / ? # %`, URL-encode those characters (for example `@` → `%40`).

## Step 4 — Test locally against Supabase

```bash
npm install
copy .env.example .env      # macOS/Linux: cp .env.example .env
# edit .env: DATABASE_URL (Step 3), JWT_SECRET, UNLOCK_TOKEN_SECRET, plus your existing GEMINI / GOOGLE / SMTP values
npm run db:check            # prints "Tables: 33 found, 0 missing. Rows: …"
npm run dev                 # open http://localhost:4000
```

Log in to the admin console with your **existing** admin username and password. The password hash was migrated
unchanged.

## Step 5 — Deploy to Vercel

**Option A: from GitHub (recommended for a team)**

1. Push the project to a GitHub repository. `.gitignore` already keeps `.env`, `node_modules` and `*.sql` out of it.
2. Vercel → **Add New… → Project** → import the repository.
3. **Framework Preset:** *Other*. Leave the Build / Output / Install settings alone, because `vercel.json` sets them.
4. Open **Environment Variables** and add the variables from Step 6 **before** clicking **Deploy**.
5. Click **Deploy**. Every later `git push` redeploys automatically.

**Option B: from your computer**

```bash
npm i -g vercel
vercel            # first time: links the folder to a new Vercel project
vercel --prod     # production deployment
```

Add the environment variables in the dashboard (Step 6), then run `vercel --prod` again.

## Step 6 — Environment variables in Vercel

Vercel → your project → **Settings → Environment Variables**. Add these for **Production** (and **Preview** if you use
preview deployments). Generate each secret with
`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.

| Variable | Value | Required |
|---|---|---|
| `DATABASE_URL` | Transaction-pooler URI from Step 3 | **yes** |
| `NODE_ENV` | `production` | **yes** |
| `JWT_SECRET` | long random string | **yes** |
| `JWT_EXPIRES_IN` | `8h` | **yes** |
| `UNLOCK_TOKEN_SECRET` | a *different* long random string | **yes**: without it applicants get randomly locked out, because each serverless instance would invent its own secret |
| `SERVE_FRONTEND` | `true` | **yes**: serves `waby-loan.html` at `/` |
| `TRUST_PROXY` | `1` | **yes**: gives per-visitor rate limits behind Vercel's proxy |
| `CORS_ORIGIN` | leave **unset** (the page is same-origin). Set only if another website must call the API | optional |
| `CHAT_SESSION_SECRET` | a *third* long random string | **yes** when the AI assistant is on. Without it, chats break when a message lands on a different instance |
| `GEMINI_CHAT_MODEL` | e.g. a cheaper "lite" Gemini model | optional |
| `CHAT_DAILY_CAP`, `CHAT_SESSION_DAILY`, `CHAT_DAILY_PER_IP`, `OCR_DAILY_CAP`, `OCR_DAILY_PER_IP`, `LOGIN_MAX_FAILS`, … | see `.env.example` (defaults are sensible) | optional |
| `GOOGLE_CLIENT_ID` | your existing value | if you use Google sign-in |
| `GEMINI_API_KEY` | your existing value | if you use payslip OCR |
| `DEMO_OTP_ENABLED` | `true` for team testing, `false` for real users | optional |
| `EMAIL_SIMULATION` | `true` (nothing sent) or `false` | optional |
| `SMTP_HOST` `SMTP_PORT` `SMTP_SECURE` `SMTP_USER` `SMTP_PASS` `SMTP_FROM` | your mail server | only if `EMAIL_SIMULATION=false` |

Don't set `PORT`, `DB_SSL` or `DB_POOL_MAX` on Vercel; the defaults are correct there. The old `DB_SERVER`,
`DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_PORT`, `DB_ENCRYPT` and `DB_TRUST_SERVER_CERTIFICATE` variables are no
longer used.

**After changing any variable, redeploy.** Deployments tab → ⋯ on the latest deployment → **Redeploy**. Vercel only
picks up new values on a new deployment.

## Step 7 — After the first deployment

1. Open `https://<your-project>.vercel.app/api/health`. It should return `{"status":"ok", …}`.
2. Open `https://<your-project>.vercel.app/`. The Waby Loan page should load, and Step 5 should show offers.
3. **Google sign-in:** Google Cloud Console → APIs & Services → Credentials → your OAuth client →
   **Authorized JavaScript origins** → add `https://<your-project>.vercel.app` (and any custom domain).
4. Log in to the admin console and check that banks, products and leads all show.
5. Share the URL with the team.

## Updating an existing deployment (schema changes)

When the database changes after you've gone live, **don't** re-run the full `WabyLoanDB_postgres.sql` on Supabase.
That script is only for a brand-new, empty project, and it would fail on the existing tables anyway. Instead, apply
the matching file from `database/migrations/`. Migrations add or alter only what changed and keep all your live
leads, users, products and audit history.

1. **Supabase → SQL Editor → New query** → paste the migration file (e.g.
   `database/migrations/2026-10-20_loan_categories.sql`) → **Run**.
   Or, from the project folder with `DATABASE_URL` in `.env`: `npm run db:migrate`, which runs every migration file in order.
2. Push the code to GitHub. Vercel redeploys automatically.

Run the migration **before** (or together with) the code push. New code that reads new columns fails on the old schema.
Every migration file runs as one transaction and records itself in the `SchemaMigrations` table, whether you run it
with `npm run db:migrate` or paste it into the SQL Editor. `npm run db:migrate` skips files that are already recorded,
and a file that changes data does so only the first time. Re-running can never undo edits you've made on the live site.

| Migration | What it changes |
|---|---|
| `2026-10-27_chat_assistant_shared_quotas.sql` | Adds the `RateLimitCounters` table (shared chat/OCR daily caps and login lockout across Vercel instances) and the three new settings `FeatureFlag_ChatAssistantEnabled`, `ChatDailyCap` and `OfficialWhatsAppNumber` (existing values are never overwritten). |
| `2026-10-20_loan_categories.sql` | Adds `Description`, `IconClass`, `FormProfile` and `IsSystem` to `MasterLoanCategories` (plus two check constraints), sets the six built-in categories to their current configuration, removes the retired `professional` category (only if nothing uses it), soft-deletes three retired occupations, removes the retired Business/Education feature-flag settings, and adds the Sinhala/Tamil card descriptions. |

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `/api/...` returns 500, and the Vercel logs say `DATABASE_URL is not set` | The variable is missing, or you didn't redeploy after adding it. |
| `password authentication failed` | Wrong password in `DATABASE_URL`, or special characters weren't URL-encoded. |
| `getaddrinfo ENOTFOUND db.xxxx.supabase.co` / timeouts | You used the Direct connection. Switch to the Transaction pooler URI (port 6543). |
| `relation "Banks" does not exist` | The SQL script wasn't run on this Supabase project (Step 2). |
| Applicants see offers locked again after unlocking | `UNLOCK_TOKEN_SECRET` isn't set on Vercel. |
| Google button missing on the live site | The Vercel URL isn't in the OAuth client's Authorized JavaScript origins. |
| Supabase project "paused" | Free-tier projects pause after a week with no activity. Restore it from the dashboard. |

To read the server logs: Vercel → project → **Logs** (or **Deployments → the deployment → Functions**).

---

## What changed in the migration (for reference)

**Database.** All 33 tables, the 865 rows, primary keys, unique constraints, all 8 indexes (including the filtered
and `INCLUDE` ones), the 90 defaults, the 37 foreign keys (with `ON DELETE CASCADE` where the original had it) and
the 7 check constraints were converted. Table and column names keep their exact casing (`"LoanProducts"`,
`"BankId"`), so every API response has the same keys as before.

| SQL Server | PostgreSQL | Why |
|---|---|---|
| `nvarchar(n)` / `varchar(n)` / `char(n)` | `citext` + `CHECK (char_length(...) <= n)` | Keeps SQL Server's **case-insensitive** comparisons, sorting and unique keys. The app relies on this: for example, it looks up lead status `'New'` while the table stores `'new'`, and admin login usernames are case-insensitive. |
| `nvarchar(max)` | `text` | |
| `bit` | `boolean` | The API already returned `true`/`false`, and the engine checks `=== true` |
| `decimal(p,s)` | `numeric(p,s)` | |
| `datetime2(7)` | `timestamp(6)` | |
| `IDENTITY(1,1)` | `GENERATED BY DEFAULT AS IDENTITY` | Counters continue after the highest migrated id |
| `GETDATE()` | `now() AT TIME ZONE 'Asia/Colombo'` | New rows use the same Sri Lanka clock as the migrated data (Supabase runs in UTC) |
| `SYSUTCDATETIME()` | `now() AT TIME ZONE 'UTC'` | |

**Backend.** `mssql` was replaced by `pg`. `src/config/db.js` exposes `query()`, `withTransaction()` and
`params()`, and sets up type parsing so numbers, booleans and dates reach the frontend in the same JS types as
before. Every repository was rewritten:

| SQL Server | PostgreSQL |
|---|---|
| `@name` parameters, `.input(...)` | `$1, $2, …` |
| `TOP n` | `LIMIT n` |
| `OUTPUT INSERTED.x` | `RETURNING x` |
| `ISNULL` | `COALESCE` |
| `MERGE` (income policies, translations) | `INSERT … ON CONFLICT … DO UPDATE` |
| `a + ' - ' + b` | `a \|\| ' - ' \|\| b` |
| `IN (1,2,3)` built as text | `= ANY($1::int[])` |
| two statements in one batch (`recordReportEmail`, `setLeadProfile`) | two statements in one transaction |
| `sql.Transaction` | `withTransaction(async (client) => …)` |
| error numbers 2627 / 2601 | SQLSTATE `23505` |

**Deployment.** `api/index.js` (the Vercel entry point), `vercel.json`, `.vercelignore`, the
`scripts/check_db.js`, `scripts/import_db.js` and `scripts/migrate_db.js` helpers, and `database/migrations/` were added. `server.js` still works for local runs.

**Serverless notes**
- **Daily limits are shared:** the chat and payslip-OCR daily caps (your guard on Gemini spend) and the admin login
  lockout are stored in the `RateLimitCounters` table, so every Vercel instance enforces the same totals.
- **Per-instance limits:** the per-minute burst limits, the in-flight limit, and the older OTP / email-report limiters
  (`express-rate-limit`) still count per instance. They're short-window protections, so that's acceptable, but they are
  not exact site-wide numbers.
- **Settings reach other instances within 30 seconds:** a change in Admin Console → Settings (for example switching the
  assistant off, or `ChatDailyCap`) takes effect at once on the instance that saved it, and within 30 seconds on the
  others.
- Vercel caps a request body at **4.5 MB**. Bulk company imports and logo uploads are well under that.
- The Sinhala/Tamil translation cache is per instance and refreshes every 5 minutes (as before, with more than
  one server).
