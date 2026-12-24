import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const COINS_DIR = fileURLToPath(new URL('./assets/coins', import.meta.url));
const MIME = { '.svg': 'image/svg+xml; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png' };
const SAFE_FILE = /^\/coins\/([a-z0-9._-]+\.(?:svg|webp|png))$/;

export function copyCoins() {
  const serve = (middlewares) => {
    middlewares.use((req, res, next) => {
      const path = (req.url ?? '').split('?')[0];
      const match = SAFE_FILE.exec(path);
      if (!match) return next();
      const file = join(COINS_DIR, match[1]);
      if (!existsSync(file)) return next();
      const ext = match[1].slice(match[1].lastIndexOf('.'));
      res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.end(readFileSync(file));
    });
  };
  return {
    name: 'intafaced-copy-coins',
    configureServer(server) {
      serve(server.middlewares);
    },
    configurePreviewServer(server) {
      serve(server.middlewares);
    },
    writeBundle({ dir }) {
      if (!dir || !existsSync(COINS_DIR)) return;
      const outDir = join(dir, 'coins');
      mkdirSync(outDir, { recursive: true });
      for (const name of readdirSync(COINS_DIR)) {
        if (!/\.(?:svg|webp|png)$/.test(name)) continue;
        copyFileSync(join(COINS_DIR, name), join(outDir, name));
      }
    },
  };
}
