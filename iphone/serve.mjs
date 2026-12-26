// The built app and nothing behind it: whoever is signed out needs no service for the recorded trade.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
const root = process.argv[2], port = Number(process.argv[3] ?? 4173);
const answers = JSON.parse(readFileSync(new URL('./answers.json', import.meta.url), 'utf8'));
const same = (a, b) => { try { const { visitor: _, ...x } = JSON.parse(a || '{}'); return JSON.stringify(x) === JSON.stringify(JSON.parse(b || '{}')); } catch { return false; } };
const kinds = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  if (/^\/(api|ws)\b/.test(path)) {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      const it = answers.find((x) => x.path === path && (!path.endsWith('replay.run') || same(body, x.body)));
      if (!it) console.log('nobody answers', path, body.slice(0, 160));
      res.writeHead(it ? it.status : 503, { 'content-type': it?.type ?? 'application/json' }).end(it?.text ?? '{}');
    });
    return;
  }
  if (!extname(path)) console.log('asked for', path);
  let file = join(root, path);
  if (!existsSync(file) || statSync(file).isDirectory()) { if (extname(path)) return void res.writeHead(404).end(); file = join(root, 'index.html'); }
  res.writeHead(200, { 'content-type': kinds[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(port, '127.0.0.1', () => console.log('serving', root, port));
