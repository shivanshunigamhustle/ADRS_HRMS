import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  const port = parseInt(env.VITE_PORT ?? '5173', 10);
  // Derive backend origin from VITE_API_URL (strip /api/v1 suffix if present)
  const apiUrl = (env.VITE_API_URL ?? 'http://localhost:4000/api/v1').trim().replace(/\/$/, '');
  const backendOrigin = apiUrl.startsWith('/')
    ? (env.VITE_API_ORIGIN ?? 'http://localhost:4000')
    : apiUrl.replace(/\/api\/v1$/, '');

  return {
    plugins: [react()],
    server: {
      host: '0.0.0.0',
      port,
      proxy: { '/api': backendOrigin },
    },
  };
});
