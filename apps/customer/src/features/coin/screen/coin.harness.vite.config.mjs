// Test harness only: serves ./harness with the real Coin screen, theme and data layer; the tests mock the API.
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
    port: Number(process.env.COIN_HARNESS_PORT ?? 4377),
    strictPort: true,
    fs: { allow: [resolve(here, '../../../../../..')] },
  },
  logLevel: 'warn',
});
