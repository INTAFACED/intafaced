import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ART_DIR = fileURLToPath(new URL('./assets/art', import.meta.url));
const MIME = { '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml; charset=utf-8' };
const SAFE_FILE = /^\/art\/([a-z0-9._-]+\.(?:webp|png|svg))$/;

export function copyArt() {
  const serve = (middlewares) => {
    middlewares.use((req, res, next) => {
      const path = (req.url ?? '').split('?')[0];
      const match = SAFE_FILE.exec(path);
      if (!match) return next();
      const file = join(ART_DIR, match[1]);
      if (!existsSync(file)) return next();
      const ext = match[1].slice(match[1].lastIndexOf('.'));
      res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.end(readFileSync(file));
    });
  };
  return {
    name: 'intafaced-copy-art',
    configureServer(server) {
      serve(server.middlewares);
    },
    configurePreviewServer(server) {
      serve(server.middlewares);
    },
    generateBundle() {
      if (!existsSync(ART_DIR)) return;
      for (const name of readdirSync(ART_DIR)) {
        if (!/\.(?:webp|png|svg)$/.test(name)) continue;
        this.emitFile({ type: 'asset', fileName: `art/${name}`, source: readFileSync(join(ART_DIR, name)) });
      }
    },
  };
}
