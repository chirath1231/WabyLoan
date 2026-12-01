# WabyLoan

Loan comparison for Sri Lanka: applicants answer three steps and every bank's offer is ranked by the **total amount they'll repay**.

| Folder | What it is | Stack |
|---|---|---|
| [`backend/`](backend) | REST API: eligibility engine, banks/products, leads, payslip OCR, admin endpoints | Node 22, Express, PostgreSQL (Supabase) |
| [`frontend/`](frontend) | Web app built from the Figma *Web* frames (landing page, 3-step eligibility, results, cost breakdown). The original admin console is kept at `/admin/`. | React 18, Vite, React Router |
| [`mobile/`](mobile) | iOS / Android app built from the Figma *mobile* frames (Home, About you, Your income, Loan details, Results, Cost breakdown) | React Native, Expo SDK 52 |
| `demo/` | The original single-file prototype these were split from (unchanged, for reference) | |

Both apps talk to the same API, and share the same loan logic (`src/lib/loan.js`, `src/lib/format.js` in each — keep them in sync).

## Run it locally

```bash
# 1. API (http://localhost:4000)
cd backend
cp .env.example .env        # fill in DATABASE_URL, JWT_SECRET, UNLOCK_TOKEN_SECRET (see backend/DEPLOYMENT.md)
npm install
npm run db:check            # confirms the database connection
npm run dev

# 2. Web app (http://localhost:5173) — proxies /api to the backend
cd frontend
npm install
npm run dev

# 3. Mobile app — scan the QR code with Expo Go (phone on the same Wi-Fi as this computer)
cd mobile
npm install
npx expo start
```

In development the mobile app finds the API automatically at `http://<this computer's LAN IP>:4000/api`. For a deployed API set
`EXPO_PUBLIC_API_URL` (mobile) and `VITE_BACKEND_URL` (web, e.g. `https://your-api.vercel.app`; `/api` is appended), and add the web app's origin to the backend's `CORS_ORIGIN`.

## Admin console

Bank, product, rate and lead management still lives in the original single-page console, now served by the web app at
`/admin/` (`frontend/public/admin/index.html`). There is no Figma design for it yet.
