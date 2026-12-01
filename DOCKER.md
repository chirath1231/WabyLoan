# Deploying Waby Loan with Docker (Linux server)

```
browser ──► :80  frontend (nginx: React app + /admin/)
                   └── /api/* ──► backend (Node API :4000, internal only) ──► PostgreSQL
```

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
