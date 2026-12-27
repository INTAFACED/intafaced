// Serves one build with the recorded answers of a TEST person or a visitor, packed as on the line, each answer after 40 ms.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { filesOf, fresh, questionsOf, readRecording } from '../apps/customer/speed/replay.mjs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const q = (n) => ({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: n } });
export const recording = readRecording();
export async function serve(dist, { visitor = true, port = 0 } = {}) {
  const files = filesOf(dist), packed = new Map(), missing = new Set(), shift = Date.now() - recording.at;
  for (const name of files.names()) if (/\.(js|css|html|svg|json|webmanifest)$/.test(name)) packed.set(name, zlib.brotliCompressSync(files.read(name).body, q(6)));
  const answerTo = (part) => {
    // Whoever signs out is a visitor from then on.
    if (/auth\.logout/.test(part)) return (visitor = true), { status: 200, body: { result: { data: { ok: true } } } };
    if (visitor && / \/api\/identity\/trpc\/auth\.refresh/.test(part)) return recording.nobody;
    const found = (visitor && recording.visitor[part]) || recording.answers[part] || alike(part);
    if (!found) missing.add(part.slice(0, 140));
    // The recording leaves out what looks like an address, and then the app can't read what the exchange says of itself.
    if (/venue\/status/.test(part)) return { ...found, body: JSON.parse(JSON.stringify(found.body).replaceAll('"token":"TEST-left-out"', `"token":"0x${'0'.repeat(38)}aa"`)) };
    return found ?? { status: 404, body: { error: { code: 'speed.not_recorded' } } };
  };
  // A visitor's charts ask at other doors than the person's who was recorded, for the same answers.
  const alike = (part) => {
    const is = part.replace('/public-book', '/book').replace('/public-trades', '/trades').replace('/chart-candles', '/candles').replace('?depth=1&', '?depth=50&');
    if (is === part) return;
    const one = recording.answers[is] ?? recording.answers[is.replace(/symbol=.*/, 'symbol=BTC-PERP')];
    return one && /chart-candles/.test(part) ? { ...one, body: { ...one.body, depth: 5000, test: true } } : one;
  };
  const open = new Map(), is = { hangs: null, pages: 0 };
  const server = http.createServer((req, res) => {
    open.set(req, [req.url.slice(-60), Date.now()]);
    res.on('close', () => open.delete(req));
    const url = new URL(req.url, 'http://x'), chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (/^\/(api|__test-wallet-provider)\//.test(url.pathname)) {
        const { how, parts } = questionsOf(req.method, req.url, Buffer.concat(chunks).toString());
        const all = parts.map(answerTo), bodies = all.map((one) => (one.at ? fresh(one.body, one.at, Date.now() - shift) : one.body));
        const body = how === 'together' ? { answers: all.map((one, i) => ({ status: one.status, body: bodies[i] })) } : how === 'batch' ? bodies : bodies[0];
        const status = how === 'together' ? 200 : how === 'batch' ? (new Set(all.map((x) => x.status)).size > 1 ? 207 : all[0].status) : all[0].status;
        const text = zlib.brotliCompressSync(Buffer.from(JSON.stringify(body)), q(4));
        setTimeout(() => {
          res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-encoding': 'br', 'content-length': text.length });
          res.end(text);
        }, 40);
        return;
      }
      const name = files.has(url.pathname) && url.pathname !== '/' ? url.pathname : path.extname(url.pathname) ? null : '/index.html';
      const one = name && files.read(name);
      if (!one) return void res.writeHead(404).end();
      if (name === '/index.html') is.pages++;
      if (is.hangs?.(name)) return;
      const br = packed.get(name), body = br ?? one.body;
      res.writeHead(200, { 'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream', 'content-length': body.length, ...(br ? { 'content-encoding': 'br' } : {}), 'cache-control': /^\/(assets|coins|brand)\//.test(name) ? 'public, max-age=31536000, immutable' : 'no-store' });
      res.end(body);
    });
  });
  await new Promise((up) => server.listen(port, '127.0.0.1', up));
  return { origin: `http://localhost:${server.address().port}`, missing, is, http: server, open: () => [...open.values()], close: () => (server.closeAllConnections(), server.close()) };
}
