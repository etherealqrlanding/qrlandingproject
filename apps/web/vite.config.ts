import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev:movil` expone la web por un túnel (cloudflared o ngrok) para probarla en el celular: el celular solo
// llega al túnel, así que la API y el login simulado se alcanzan a través de este mismo servidor.
const viaTunel = process.env.VITE_DEV_PROXY === '1';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    allowedHosts: true,
    ...(viaTunel && {
      proxy: {
        // Origin fijo: la API en local solo acepta localhost por CORS y desde acá la llamada sale del servidor.
        '/api': { target: 'http://localhost:4000', headers: { origin: 'http://localhost:5173' } },
        '/auth/v1': { target: `http://localhost:${process.env.MOCK_AUTH_PORT || 54321}` },
      },
    }),
  },
});
