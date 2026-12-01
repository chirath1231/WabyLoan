# Waby Loan web app — Vite build served by nginx (which also proxies /api to the backend)
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Leave empty to call the API on the same origin (/api, proxied by nginx). Only set it if the API lives elsewhere.
ARG VITE_BACKEND_URL=
ARG VITE_API_URL=
ENV VITE_BACKEND_URL=$VITE_BACKEND_URL VITE_API_URL=$VITE_API_URL
# vite.config.js also writes the API base into the admin console (dist/admin/index.html).
RUN npm run build

FROM nginx:1.27-alpine
# Rendered to /etc/nginx/conf.d/default.conf at start; only ${API_UPSTREAM} is substituted.
ENV API_UPSTREAM=backend:4000     NGINX_ENVSUBST_FILTER=^API_UPSTREAM$
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
