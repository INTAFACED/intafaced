import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { copyCoins } from '../vite-coins.mjs';
import { copyArt } from '../vite-art.mjs';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  esbuild: { jsx: 'automatic' },
  plugins: [tailwindcss(), copyCoins(), copyArt()],
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.mjs', '.json'],
  },
  server: { host: '127.0.0.1', port: 3290, strictPort: true },
  build: { outDir: fileURLToPath(new URL('../.gallery-dist', import.meta.url)), emptyOutDir: true, assetsInlineLimit: 0 },
});
