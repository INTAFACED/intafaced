// Dev harness only: serves ./harness, the desk contract's quotes slice, against our back end through the same proxies
// as `pnpm dev` (svc-trade's venue reads at CUSTOMER_EDGE_URL, svc-ws's stream at CUSTOMER_WS_URL).
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: join(here, 'harness'),
  esbuild: { jsx: 'automatic' },
  plugins: [tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.DESK_QUOTES_PORT ?? 4348),
    strictPort: true,
    fs: { allow: [resolve(here, '../../../../../../../..')] },
    proxy: {
      '/api': { target: process.env.CUSTOMER_EDGE_URL ?? 'http://127.0.0.1:4000', changeOrigin: false },
      '/ws': { target: process.env.CUSTOMER_WS_URL ?? 'ws://127.0.0.1:4014', ws: true, rewrite: (path) => path.replace(/^\/ws/, '') },
    },
  },
  logLevel: 'warn',
});
