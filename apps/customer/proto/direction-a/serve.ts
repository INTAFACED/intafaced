import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoHandler } from './answers';

/** Serves the built trial from its own folder: `node serve.mjs [port]`. Only this computer can reach it. */
const site = fileURLToPath(new URL('./site', import.meta.url));
const port = Number(process.argv[2] ?? 47311);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};
const answer = demoHandler();
createServer((req, res) => {
  void answer(req, res, () => {
    const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    const asked = join(site, path);
    const file =
      asked.startsWith(site) && existsSync(asked) && statSync(asked).isFile() ? asked : extname(path) ? null : join(site, 'index.html');
    if (!file) {
      res.statusCode = 404;
      return void res.end();
    }
    res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
    res.setHeader('cache-control', file.endsWith('.html') ? 'no-cache' : 'max-age=31536000, immutable');
    createReadStream(file).pipe(res);
  });
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/trade/futures`));
