import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: here,
  esbuild: { jsx: 'automatic' },
  resolve: { extensions: ['.ts', '.tsx', '.js', '.mjs', '.json'] },
  server: { host: '127.0.0.1', port: Number(process.env.APP_SCREENS_PORT ?? 4791), strictPort: true },
  preview: { host: '127.0.0.1', port: Number(process.env.APP_SCREENS_PORT ?? 4791), strictPort: true },
  build: { outDir: fileURLToPath(new URL('../.app-screens-dist', import.meta.url)), emptyOutDir: true },
  logLevel: 'warn',
});
