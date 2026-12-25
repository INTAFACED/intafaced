// Serves the built app with a recorded play-money tester's answers, so that a machine without any sign-in can show every room.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { gunzipSync } from 'node:zlib';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg' };
const OUT = new Set(['first', 'signin', 'signup', 'borrow']);
const loose = (u) => decodeURIComponent(u).replace(/\d{9,}/g, '#').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, '#');
export function open(dist, file, port) {
  const { rooms } = JSON.parse(gunzipSync(readFileSync(file)));
  let room = null, out = false, turn = new Map(), ws = 0, missed = new Set();
  const answer = (m, u, b) => {
    const [p] = u.split('?');
    for (const same of [(r) => r.u === u && r.b === b, (r) => loose(r.u) === loose(u), (r) => r.u.split('?')[0] === p]) {
      const all = room.http.filter((r) => r.m === m && same(r));
      if (all.length) { const k = m + u, n = turn.get(k) ?? 0; turn.set(k, n + 1); return all[Math.min(n, all.length - 1)]; }
    }
    // A room that was read in a tab beside another one shares what that one had asked: its sign-in.
for (const [n, x] of Object.entries(rooms)) { if (OUT.has(n) !== out) continue; const r = x.http.find((r) => r.m === m && r.s < 400 && loose(r.u) === loose(u)); if (r) return r; }
    missed.add(m + ' ' + p); return null;
  };
  const server = createServer(async (q, a) => {
    const u = new URL(q.url, 'http://x'), f = normalize(join(dist, decodeURIComponent(u.pathname)));
    let b = ''; for await (const c of q) b += c;
    if (f.startsWith(normalize(dist)) && u.pathname !== '/' && existsSync(f) && statSync(f).isFile()) return a.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' }).end(readFileSync(f));
    if (!/^\/(api|ws|__)/.test(u.pathname) && q.method === 'GET') return a.writeHead(200, { 'content-type': TYPES['.html'] }).end(readFileSync(join(dist, 'index.html')));
    const r = room && answer(q.method, u.pathname + u.search, b);
    if (!r) return a.writeHead(503, { 'content-type': 'application/json' }).end('{}');
    a.writeHead(r.s, r.c ? { 'content-type': r.c } : {}).end(r.s === 304 || r.s === 204 ? undefined : Buffer.from(r.d, 'base64'));
  });
  server.on('upgrade', (q, s) => {
    const key = createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const proto = q.headers['sec-websocket-protocol']?.split(',')[0].trim();
    s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n${proto ? `Sec-WebSocket-Protocol: ${proto}\r\n` : ''}\r\n`);
    s.on('error', () => {}); s.on('data', () => {});
    const all = (room?.ws ?? []).filter((w) => w.f.some((f) => f[1])), one = all[ws++ % Math.max(1, all.length)]; if (!one) return;
    const from = Date.now(), end = one.f.at(-1)[0] + 500;
    const send = (text) => { const d = Buffer.from(text), n = d.length, h = n < 126 ? Buffer.from([129, n]) : n < 65536 ? Buffer.from([129, 126, n >> 8, n & 255]) : (() => { const x = Buffer.alloc(10); x[0] = 129; x[1] = 127; x.writeBigUInt64BE(BigInt(n), 2); return x; })(); if (!s.destroyed) s.write(Buffer.concat([h, d])); };
    let i = 0, lap = 0; const go = setInterval(() => { if (s.destroyed) return clearInterval(go); for (; i < one.f.length && one.f[i][0] + lap * end <= Date.now() - from; i++) if (one.f[i][1]) send(one.f[i][2]); if (i >= one.f.length) { i = one.f.findIndex((f) => f[0] > 2000); lap++; if (i < 0) clearInterval(go); } }, 15);
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ rooms, use(name) { room = rooms[name]; out = OUT.has(name); turn = new Map(); ws = 0; missed = new Set(); return room; }, missed: () => [...missed], close: () => server.close() })));
}
