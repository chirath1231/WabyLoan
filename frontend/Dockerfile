# Waby Loan web app — Vite build served by nginx (which also proxies /api to the backend)
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Leave empty to call the API on the same origin (/api, proxied by nginx). Only set it if the API lives elsewhere.
ARG VITE_API_URL=
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build \
 # The admin console guesses ":4000" when served on a non-standard port; pin it to the same-origin proxy instead.
 && sed -i 's|<meta name="waby-api-base" content="">|<meta name="waby-api-base" content="/api">|' dist/admin/index.html

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
