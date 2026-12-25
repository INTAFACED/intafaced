// Serves the built app with a recorded play-money tester's answers, so that a machine without any sign-in can show every room.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { gunzipSync } from 'node:zlib';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.jpg': 'image/jpeg',
};
const OUT = new Set(['first', 'signin', 'signup', 'borrow']);
const loose = (u) =>
  decodeURIComponent(u)
    .replace(/\d{9,}/g, '#')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, '#');
export function open(dist, file, port) {
  const { rooms } = JSON.parse(gunzipSync(readFileSync(file)));
  // One long recording of a signed-in person, taken apart: a question that went out together with others is answered by itself too.
  const libFile = join(dirname(file), 'lib.json.gz'),
    lib = existsSync(libFile) ? JSON.parse(gunzipSync(readFileSync(libFile))) : null,
    parts = [];
  const text = (x) => Buffer.from(x.d, 'base64').toString(),
    json = (x) => {
      try {
        return JSON.parse(text(x));
      } catch {
        return null;
      }
    };
  const asks = (u) => new URL(u, 'http://x').searchParams.getAll('ask'),
    put = (u, s, body) => body !== undefined && parts.push({ u, s, body });
  const batch = (u) => {
    const x = new URL(u, 'http://x'),
      i = x.pathname.indexOf('/trpc/');
    if (i < 0) return null;
    const names = x.pathname.slice(i + 6).split(',');
    let input = {};
    try {
      input = JSON.parse(x.searchParams.get('input') ?? '{}');
    } catch {}
    const many = x.searchParams.get('batch') === '1';
    return {
      many,
      list: names.map((n, k) => `${x.pathname.slice(0, i + 6)}${n}?input=${JSON.stringify(many ? (input[k] ?? null) : input)}`),
    };
  };
  const each = (x, m = 'GET') => {
    if (m !== 'GET') return;
    const body = json(x),
      b = batch(x.u);
    if (x.u.startsWith('/api/v1/together'))
      asks(x.u).forEach((u, i) => {
        const a = body?.answers?.[i];
        if (a?.status === 200) {
          put(u, 200, a.body);
          const t = batch(u);
          if (t && !t.many) put(t.list[0], 200, a.body);
        }
      });
    else if (b)
      b.list.forEach((u, i) => {
        const a = b.many ? body?.[i] : body;
        if (a) put(u, a.error ? (a.error.data?.httpStatus ?? 500) : 200, a);
      });
    else put(x.u, x.s, body ?? undefined);
  };
  for (const x of lib?.http ?? []) each(x, x.m);
  // The clock stands right after the last answer that was recorded: a figure from the future is refused, and an old one is said to be old.
  const latest = Math.max(
    0,
    ...parts.flatMap((p) =>
      [
        ...JSON.stringify(p.body)
          .slice(0, 400)
          .matchAll(/"(?:asOf|reportedAt)":"([^"]+)"/g),
      ]
        .map((m) => Date.parse(m[1]))
        .filter(Number.isFinite),
    ),
  );
  const path = (u) => u.split('?')[0],
    pick = (u) => {
      const near = parts.filter((p) => path(p.u) === path(u));
      if (!near.length) return null;
      const want = new URL(u, 'http://x').searchParams,
        score = (p) => {
          let n = p.s < 400 ? 1 : 0;
          for (const [k, v] of new URL(p.u, 'http://x').searchParams)
            if (want.get(k) === v) n += /symbol|coin|range|interval|input|owner/.test(k) ? 10 : 1;
            else if (/symbol|coin|range|interval/.test(k)) n -= 100;
          return n;
        };
      return near.map((p) => [score(p), p]).reduce((a, b) => (b[0] >= a[0] ? b : a));
    };
  const fromLib = (m, u) => {
    if (m !== 'GET') return null;
    const out = (s, b) => ({ s, c: 'application/json', d: Buffer.from(JSON.stringify(b)).toString('base64') });
    if (u.startsWith('/api/v1/together'))
      return out(200, {
        answers: asks(u).map((a) => {
          const t = batch(a),
            got = pick(t && !t.many ? t.list[0] : a);
          if (!got || got[0] < 0) {
            missed.add('part ' + a.slice(0, 110));
            return { status: 503, body: {} };
          }
          return { status: got[1].s, body: got[1].body };
        }),
      });
    const b = batch(u);
    if (b) {
      const all = b.list.map((x) => {
        const got = pick(x);
        if (!got) missed.add('call ' + x.slice(0, 110));
        return got?.[1].body ?? { error: { message: 'x', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } } };
      });
      return out(b.many ? 200 : (all[0].error?.data?.httpStatus ?? 200), b.many ? all : all[0]);
    }
    const got = pick(u);
    return got && got[0] >= 0 ? out(got[1].s, got[1].body) : null;
  };
  let room = null,
    out = false,
    turn = new Map(),
    ws = 0,
    missed = new Set();
  const answer = (m, u, b) => {
    const [p] = u.split('?');
    if (lib && !out) {
      const r = p.endsWith('.js') ? null : fromLib(m, u);
      if (r) return r;
      const x = lib.http.filter((r) => r.m === m && r.u.split('?')[0] === p && r.s < 400);
      if (x.length) return x.find((r) => r.b === b) ?? x.at(-1);
      missed.add(m + ' ' + u.slice(0, 110));
      return null;
    }
    for (const same of [(r) => r.u === u && r.b === b, (r) => loose(r.u) === loose(u), (r) => r.u.split('?')[0] === p]) {
      const all = room.http.filter((r) => r.m === m && same(r));
      if (all.length) {
        const k = m + u,
          n = turn.get(k) ?? 0;
        turn.set(k, n + 1);
        return all[Math.min(n, all.length - 1)];
      }
    }
    // A room that was read in a tab beside another one shares what that one had asked: its sign-in.
    for (const [n, x] of Object.entries(rooms)) {
      if (OUT.has(n) !== out) continue;
      const r = x.http.find((r) => r.m === m && r.s < 400 && loose(r.u) === loose(u));
      if (r) return r;
    }
    missed.add(m + ' ' + p);
    return null;
  };
  const server = createServer(async (q, a) => {
    const u = new URL(q.url, 'http://x'),
      f = normalize(join(dist, decodeURIComponent(u.pathname)));
    let b = '';
    for await (const c of q) b += c;
    if (f.startsWith(normalize(dist)) && u.pathname !== '/' && existsSync(f) && statSync(f).isFile())
      return a
        .writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' })
        .end(readFileSync(f));
    if (!/^\/(api|ws|__)/.test(u.pathname) && q.method === 'GET')
      return a.writeHead(200, { 'content-type': TYPES['.html'] }).end(readFileSync(join(dist, 'index.html')));
    const r = room && answer(q.method, u.pathname + u.search, b);
    if (!r) return a.writeHead(503, { 'content-type': 'application/json' }).end('{}');
    a.writeHead(r.s, r.c ? { 'content-type': r.c } : {}).end(r.s === 304 || r.s === 204 ? undefined : Buffer.from(r.d, 'base64'));
  });
  server.on('upgrade', (q, s) => {
    const key = createHash('sha1')
      .update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    const proto = q.headers['sec-websocket-protocol']?.split(',')[0].trim();
    s.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n${proto ? `Sec-WebSocket-Protocol: ${proto}\r\n` : ''}\r\n`,
    );
    s.on('error', () => {});
    s.on('data', () => {});
    const all = ((lib && !out ? lib.ws : room?.ws) ?? []).filter((w) => w.f.some((f) => f[1])),
      one = all[ws++ % Math.max(1, all.length)];
    if (!one) return;
    const from = Date.now(),
      end = one.f.at(-1)[0] + 500;
    const send = (text) => {
      const d = Buffer.from(text),
        n = d.length,
        h =
          n < 126
            ? Buffer.from([129, n])
            : n < 65536
              ? Buffer.from([129, 126, n >> 8, n & 255])
              : (() => {
                  const x = Buffer.alloc(10);
                  x[0] = 129;
                  x[1] = 127;
                  x.writeBigUInt64BE(BigInt(n), 2);
                  return x;
                })();
      if (!s.destroyed) s.write(Buffer.concat([h, d]));
    };
    let i = 0,
      lap = 0;
    const go = setInterval(() => {
      if (s.destroyed) return clearInterval(go);
      for (; i < one.f.length && one.f[i][0] + lap * end <= Date.now() - from; i++) if (one.f[i][1]) send(one.f[i][2]);
      if (i >= one.f.length) {
        i = one.f.findIndex((f) => f[0] > 2000);
        lap++;
        if (i < 0) clearInterval(go);
      }
    }, 15);
  });
  return new Promise((ok) =>
    server.listen(port, '127.0.0.1', () =>
      ok({
        rooms,
        use(name) {
          room = lib && !OUT.has(name) ? { ...rooms[name], at: (latest || lib.at) + 1000, keep: { ...lib.keep[name] } } : rooms[name];
          out = OUT.has(name);
          turn = new Map();
          ws = 0;
          missed = new Set();
          return room;
        },
        missed: () => [...missed],
        close: () => server.close(),
      }),
    ),
  );
}
