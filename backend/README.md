# Waby Loan API

Backend for Waby Loan | WABYBIX AI — serves bank/product/eligibility data from PostgreSQL (Supabase).
This folder is **API only**: the web app is in [`../frontend`](../frontend) and the mobile app in [`../mobile`](../mobile).
(The original single-file page, `waby-loan.html`, now lives at `../frontend/public/admin/index.html`.)

## Setup

The API runs on **PostgreSQL (Supabase)** and deploys to **Vercel**. Full step-by-step instructions,
including every environment variable, are in [`DEPLOYMENT.md`](DEPLOYMENT.md).

Local development:

1. Create the database: run `WabyLoanDB_postgres.sql` once in the Supabase SQL Editor (or against any
   PostgreSQL 14+ database with `psql -f`). It creates all 33 tables with keys, constraints and seed data, plus two small PostgreSQL-only helper tables (`RateLimitCounters`, `SchemaMigrations`).
2. `npm install`
3. `cp .env.example .env` and fill in your real values — at minimum `DATABASE_URL`, `JWT_SECRET` and
   `UNLOCK_TOKEN_SECRET`. **Never commit `.env`.**
4. `npm run db:check` — confirms the connection and prints every table's row count.
   Already have a database from an earlier version? Don't re-import: run `npm run db:migrate` instead
   (see "Updating an existing deployment" in `DEPLOYMENT.md`).
5. `npm run dev` (or `npm start`); the API listens on http://localhost:4000/api. The server fails fast at startup if it
   can't reach the database.

The seeded `admin` account keeps the password it had on SQL Server. To create another admin directly in SQL:
```sql
-- Generate a bcrypt hash for your chosen password first (see below), then:
INSERT INTO "Users" ("Username", "Email", "PasswordHash", "RoleId", "CreatedBy")
VALUES ('admin2', 'admin2@wabybix.ai', '<bcrypt-hash-here>',
        (SELECT "RoleId" FROM "MasterRoles" WHERE "Code" = 'admin'), 'setup');
```
Generate the hash with:
```bash
node -e "require('bcryptjs').hash('your-password', 12).then(console.log)"
```

Writing SQL against this database: table and column names are mixed-case, so they must be **double-quoted**
(`SELECT "Name" FROM "Banks"`) — unquoted names are folded to lower case by PostgreSQL and won't be found.

## API surface

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | none | Liveness check |
| POST | `/api/auth/login` | none | Returns a JWT |
| POST | `/api/auth/users` | admin | Create an admin/editor/viewer account |
| GET | `/api/master-data` | none | Every lookup table in one call (sectors, occupations, categories, etc.) |
| GET | `/api/master-data/settings` | none | System settings (150k threshold, retirement age, feature flags) |
| GET | `/api/banks` | none | All active banks |
| GET | `/api/banks/:bankId` | none | One bank, fully expanded (max terms, allowed sectors, remarks) |
| POST/PUT/DELETE | `/api/banks[/:bankId]` | admin/editor | Bank CRUD |
| GET | `/api/banks/:bankId/products` | none | A bank's products |
| POST/DELETE | `/api/banks/:bankId/products[/:productId]` | admin/editor | Product CRUD |
| GET | `/api/company-lists/employer-names` | none | Flat autocomplete list for Step 2 |
| GET/POST | `/api/company-lists/bank/:bankId` | admin/editor (POST) | A bank's approved-employer lists |
| POST | `/api/company-lists/:listId/entries` | admin/editor | Add one company |
| POST | `/api/company-lists/:listId/entries/bulk` | admin/editor | CSV/Excel bulk import |
| DELETE | `/api/company-lists/entries/:entryId` | admin/editor | Remove one company |
| POST | `/api/eligibility/evaluate` | none | **The core Step 5 calculation** |
| POST | `/api/leads` | none | Consultation/callback form submission |
| GET | `/api/leads` | admin/editor | Leads admin tab |
| PATCH | `/api/leads/:leadId/status` | admin/editor | Update a lead's pipeline stage |

## What's genuinely complete vs. a starting point

The schema, CRUD repositories, and routing are complete and match the real
data currently in `waby-loan.html`. `eligibilityService.js` is a **correct
but partial** port — it handles the core salaried-applicant path (income
calculation, DTI capacity, sector/occupation/gender/employer-list gating
with the LKR 150,000 override, amortized EMI) and its core math is verified
against the same worked example used to validate the original front-end
engine. It does **not** yet include vehicle-leasing asset caps, existing-loan
settlement mode, retirement-age term capping, joint-applicant income, or
promotional/professional-scheme rate variants — each is called out with a
comment in the file as a clear extension point, ported from the
corresponding function in `waby-loan.html`'s own `<script>` block.

## Migrating the front-end

`waby-loan.html` currently reads everything from in-memory JS constants
(`BANKS_DEFAULT`, `COMPANY_LISTS_DEFAULT`, etc.) and persists admin edits to
`localStorage`. Moving to this API means replacing those reads with `fetch()`
calls to the endpoints above — this is the larger remaining piece of work,
not a small wrapper change, since every render function that currently reads
`state.admin.banks` synchronously needs to instead await a network response.
