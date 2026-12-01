import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Where the browser sends API calls.
 *   VITE_API_URL      full API base (e.g. https://api.example.com/api), wins when set
 *   VITE_BACKEND_URL  backend origin (e.g. https://api.example.com); "/api" is appended unless already there
 *   neither           "/api" on the same origin (Vite dev proxy / nginx in Docker)
 */
function resolveApiBase(env) {
  const trim = (v) => String(v || '').trim().replace(/\/+$/, '');
  const apiUrl = trim(env.VITE_API_URL);
  if (apiUrl) return apiUrl;
  const backend = trim(env.VITE_BACKEND_URL);
  if (backend) return /\/api$/.test(backend) ? backend : `${backend}/api`;
  return '/api';
}

/** Writes the API base into the admin console's <meta name="waby-api-base"> in the built output. */
function adminApiBase(apiBase) {
  let outDir = 'dist';
  return {
    name: 'waby-admin-api-base',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    closeBundle() {
      const file = path.join(outDir, 'admin', 'index.html');
      if (!fs.existsSync(file)) return;
      const html = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, html.replace(
        /<meta name="waby-api-base" content="[^"]*">/,
        `<meta name="waby-api-base" content="${apiBase.replace(/"/g, '&quot;')}">`,
      ));
    },
  };
}

// In development every /api request is proxied to the backend (../backend, port 4000 by default), so the app
// and the API share one origin and no CORS setup is needed. In production set VITE_BACKEND_URL instead.
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const apiBase = resolveApiBase(env);
  return {
    plugins: [react(), adminApiBase(apiBase)],
    define: { __WABY_API_BASE__: JSON.stringify(apiBase) },
    server: {
      port: 5173,
      proxy: {
        '/api': { target: env.BACKEND_URL || 'http://localhost:4000', changeOrigin: true },
      },
    },
  };
});
