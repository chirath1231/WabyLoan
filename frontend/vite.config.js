import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// In development every /api request is proxied to the backend (../backend, port 4000 by default), so the app
// and the API share one origin and no CORS setup is needed. In production set VITE_API_URL instead.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: env.BACKEND_URL || 'http://localhost:4000', changeOrigin: true },
      },
    },
  };
});
