# Deploying Waby Loan with Docker (Linux server)

```
browser ──► :80  frontend (nginx: React app + /admin/)
                   └── /api/* ──► backend (Node API :4000, internal only) ──► PostgreSQL
```

> Using **Dokploy**? Skip to [Deploy with Dokploy](#deploy-with-dokploy).

## 1. Install Docker on the server (Ubuntu/Debian)
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # log out / in afterwards
```

## 2. Copy the project and configure
```bash
git clone <your-repo> wabyloan && cd wabyloan
cp backend/.env.example backend/.env      # fill in DB connection, JWT_SECRET, UNLOCK_TOKEN_SECRET,
                                          # CHAT_SESSION_SECRET, GEMINI_API_KEY, GOOGLE_CLIENT_ID, SMTP_* ...
cp .env.docker.example .env               # optional: HTTP_PORT, TRUST_PROXY
```
In `backend/.env` you can leave `CORS_ORIGIN` empty: the site and the API share one origin.
Generate secrets with: `openssl rand -hex 48`

## 3. Start
```bash
docker compose up -d --build
docker compose ps
docker compose logs -f backend
```
Open `http://<server-ip>/`. The admin console is at `http://<server-ip>/admin/`.

## Optional: PostgreSQL in Docker
1. Copy your dump to `backend/WabyLoanDB_2026-11-16.sql` (it is git-ignored, so copy it with scp).
2. Set `POSTGRES_PASSWORD` in the root `.env`.
3. In `backend/.env`, set:
   ```
   DATABASE_URL=postgresql://wabyloan:<POSTGRES_PASSWORD>@db:5432/wabyloan
   DB_SSL=false
   ```
4. `docker compose -f docker-compose.yml -f docker-compose.db.yml up -d --build`

The dump is imported only the first time the `pgdata` volume is created.
To re-import, run `docker compose -f docker-compose.yml -f docker-compose.db.yml down -v`. This **deletes the data**.

## HTTPS
Put a reverse proxy on the host in front of it, for example Caddy:
```
# /etc/caddy/Caddyfile
yourdomain.com {
    reverse_proxy 127.0.0.1:8080
}
```
Set `HTTP_PORT=8080` and `TRUST_PROXY=2` in `.env`, then run `docker compose up -d`.
Add `https://yourdomain.com` to the Google OAuth client's **Authorized JavaScript origins**.

## Updating
```bash
git pull && docker compose up -d --build && docker image prune -f
```

## Deploy with Dokploy

Dokploy uses its own file, `docker-compose.dokploy.yml`. It publishes no host ports, reads settings from Dokploy's Environment tab, and runs behind Dokploy's Traefik with HTTPS.

```
browser ──► Traefik (Dokploy, 443) ──► frontend (nginx :80) ──► /api/* ──► backend (:4000) ──► PostgreSQL
```

1. **Database.** Use one of these:
   - In Dokploy, open the same project and choose **Create Service → Database → PostgreSQL**. Deploy it, then copy its **Internal Connection URL**. To load your data, use the database's backup/restore, or run `psql` from its terminal with the dump.
   - Or use Supabase (pooler URI).
2. **App.** In the same project, choose **Create Service → Compose**.
   - Provider: GitHub/Git, pointing at this repo and branch `main`.
   - Compose Path: `./docker-compose.dokploy.yml`
3. **Environment tab.** Paste the contents of `.env.dokploy.example` and fill it in. `DATABASE_URL` is required, and so are the three secrets (generate each with `openssl rand -hex 48`). Click Save.
4. **Domains tab.** Add a domain with service `frontend`, port `80`, HTTPS on, and certificate Let's Encrypt. First point the domain's DNS A record at the server.
5. Click **Deploy**. Check the **Logs** tab for both `backend` and `frontend`.
6. Add `https://your-domain` under **Authorized JavaScript origins** in your Google OAuth client.

Notes:
- Do not add `ports:` or `container_name:`. Dokploy and Traefik handle routing.
- After changing an environment variable, redeploy. Changes to `VITE_*` take effect only after a rebuild, which a redeploy does.
- To deploy automatically on every push, enable **Auto Deploy** (GitHub provider), or use the webhook URL from the Deployments tab.
