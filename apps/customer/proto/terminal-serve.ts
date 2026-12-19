import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoHandler } from './terminal-demo-answers';

const root = fileURLToPath(new URL('.', import.meta.url));
const site = join(root, 'site');
const port = Number(process.env.PORT ?? 47313);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

const answer = demoHandler();
const server = createServer((req, res) => {
  void answer(req, res, () => {
    const rawPath = new URL(req.url ?? '/', 'http://x').pathname;
    const clean = normalize(decodeURIComponent(rawPath)).replace(/^(\.\.[/\\])+/, '');
    const asked = join(site, clean);
    const file =
      asked.startsWith(site) && existsSync(asked) && statSync(asked).isFile() ? asked : extname(clean) ? null : join(site, 'index.html');
    if (!file) {
      res.statusCode = 404;
      return void res.end();
    }
    res.setHeader('content-type', TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
    res.setHeader('cache-control', file.endsWith('.html') ? 'no-cache' : 'max-age=31536000, immutable');
    createReadStream(file).pipe(res);
  });
});

server.listen(port, '127.0.0.1', () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  console.log(`http://127.0.0.1:${actualPort}/trade/futures`);
});
