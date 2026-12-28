// Stands in for the services while the ruler counts: it serves a build of the app and gives every question the answer that the recording holds, so
// two builds are measured on the same money, prices and moment. It holds nothing real: the recording is a TEST person's.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import http from 'node:http';
import http2 from 'node:http2';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** JSON, with every long list of the same kind of thing as a table (record.mjs). */
export const RECORDING = path.join(HERE, 'recording.txt');
const listOf = ({ TABLE, rows }) => rows.map(([kind, ...values]) => Object.fromEntries(TABLE[kind].map((name, i) => [name, values[i]])));
export const readRecording = (file = RECORDING) =>
  JSON.parse(fs.readFileSync(file, 'utf8'), (_, value) => (Array.isArray(value?.TABLE) ? listOf(value) : value));

/** Playwright's own browser, the machine's Chrome, or the Chromium that lies ready where nothing can be installed. Two builds are compared in the same one. */
export async function openBrowser(chromium, options = {}) {
  const ready = process.env.PLAYWRIGHT_BROWSERS_PATH ?? '/opt/pw-browsers';
  const lies = fs.globSync(`${ready}/chromium{,_headless_shell}-*/chrome-*/{chrome,chrome-headless-shell,headless_shell}`).sort();
  let why;
  for (const own of [{}, { channel: 'chrome' }, ...lies.map((executablePath) => ({ executablePath }))]) {
    try {
      return await chromium.launch({ ...options, ...own });
    } catch (error) {
      why ??= error;
    }
  }
  throw why;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};
const SMALL = /\.(js|css|html|svg|json|webmanifest)$/;
/** Moments differ from one opening to the next and say nothing about what is asked. */
const timeless = (text) =>
  text
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z/g, '@')
    .replace(/\d{4}-\d\d-\d\d(?!\d)/g, '@')
    .replace(/(?<![\d.x])1[6-9]\d{11}(?!\d)/g, '@')
    .replace(/(?<![\d.x])1[6-9]\d{8}(?!\d)/g, '@');

const stable = (value) =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, stable(value[key])]),
        )
      : value;
const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** What one request asks, taken apart: a bundle or a batch is as many questions as it carries, whatever they travel with. */
export function questionsOf(method, address, body) {
  const url = new URL(address, 'http://x');
  if (url.pathname === '/api/v1/together')
    return { how: 'together', parts: url.searchParams.getAll('ask').map((ask) => questionsOf('GET', ask, '').parts[0]) };
  const trpc = /^(\/api\/[\w-]+\/trpc\/)(.+)$/.exec(url.pathname);
  if (trpc) {
    const batch = url.searchParams.has('batch');
    const given = parsed(method === 'GET' ? (url.searchParams.get('input') ?? 'null') : body || 'null');
    const parts = trpc[2].split(',').map((name, i) => {
      const input = batch ? given?.[i] : given;
      return `${method} ${trpc[1]}${name} ${input == null ? '' : timeless(JSON.stringify(stable(input)))}`.trim();
    });
    return { how: batch ? 'batch' : 'one', parts };
  }
  const rpc = url.pathname.startsWith('/__test-wallet-provider/') ? parsed(body || 'null') : undefined;
  if (rpc?.method) {
    // The newest block's number is a moment, too.
    const params = (rpc.params ?? []).filter((one) => typeof one !== 'string' || !/^0x[0-9a-f]{1,8}$/.test(one));
    return { how: 'one', parts: [`${method} ${url.pathname} ${rpc.method} ${timeless(JSON.stringify(stable(params)))}`] };
  }
  const query = [...url.searchParams].filter(([name]) => name !== 'bars' && name !== 'inm').sort(([a], [b]) => (a < b ? -1 : 1));
  const words = query.map(([name, value]) => `${name}=${value}`).join('&');
  return { how: 'one', parts: [`${method} ${url.pathname}${words ? `?${timeless(words)}` : ''}${body ? ` ${timeless(body)}` : ''}`] };
}

/**
 * The same answer, said now. Every moment near the one it was recorded at (when it was read, until when it holds) moves along, so that nothing in it is
 * older or younger than it was. What happened before, such as a trade, stays when it was.
 */
const [BEFORE, AFTER] = [90_000, 3_600_000];
export function fresh(body, then, now) {
  const near = (ms) => ms >= then - BEFORE && ms <= then + AFTER;
  const move = (one) => {
    if (typeof one === 'string') {
      if (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(one) && near(Date.parse(one))) return new Date(Date.parse(one) + now - then).toISOString();
      if (/^0x[0-9a-f]{8}$/i.test(one) && near(Number(one) * 1000))
        return `0x${Math.round((Number(one) * 1000 + now - then) / 1000).toString(16)}`;
      return one;
    }
    if (typeof one === 'number')
      return near(one) ? one + now - then : Number.isInteger(one) && near(one * 1000) ? Math.round((one * 1000 + now - then) / 1000) : one;
    if (Array.isArray(one)) return one.map(move);
    if (one && typeof one === 'object')
      return Object.fromEntries(Object.entries(one).map(([key, value]) => [key, key === 't' || key === 'openTime' ? value : move(value)]));
    return one;
  };
  return move(body);
}

/** What changed, in the form of RFC 9842: eight fixed bytes, the print of the older file, and the new one packed with the older one at hand. */
const sinceThen = (body, old) =>
  Buffer.concat([
    Buffer.from([0x5e, 0x2a, 0x4d, 0x18, 0x20, 0, 0, 0]),
    createHash('sha256').update(old).digest(),
    zlib.zstdCompressSync(body, {
      dictionary: old,
      params: { [zlib.constants.ZSTD_c_compressionLevel]: 19, [zlib.constants.ZSTD_c_windowLog]: 23 },
    }),
  ]);

/** A key for this one run, which only this machine's own test browser is told to believe. */
let made;
function ownKey() {
  if (made) return made;
  const { stdout } = spawnSync('openssl', 'req -x509 -newkey rsa:2048 -nodes -keyout - -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost'.split(' '), { encoding: 'utf8' });
  const part = (what) => stdout.match(new RegExp(`-----BEGIN ${what}-----[^]+?-----END ${what}-----`))?.[0];
  return (made = { key: part('PRIVATE KEY'), cert: part('CERTIFICATE') });
}
/** What a test browser is started with, so that it takes this key as a real one. If it only looked past it, it would keep no older file at hand. */
export function believes() {
  const print = createHash('sha256').update(new X509Certificate(ownKey().cert).publicKey.export({ type: 'spki', format: 'der' }));
  return [`--ignore-certificate-errors-spki-list=${print.digest('base64')}`];
}

/** The built files, each with its weight on the line. */
export function filesOf(dist) {
  const files = new Map();
  const add = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) add(file);
      else if (!/\.(map|br|gz)$/.test(entry.name)) files.set(`/${path.relative(dist, file).split(path.sep).join('/')}`, { file });
    }
  };
  add(dist);
  return {
    has: (name) => files.has(name),
    names: () => [...files.keys()],
    read(name) {
      const one = files.get(name);
      if (!one) return null;
      one.body ??= fs.readFileSync(one.file);
      one.raw ??= one.body.length;
      // The strength a person's browser gets it in differs with the server; this one is fixed, so a weight changes only with the file.
      if (SMALL.test(name)) one.packed ??= zlib.brotliCompressSync(one.body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } });
      one.line ??= one.packed?.length ?? one.raw;
      return one;
    },
  };
}

/**
 * The server. An answer to a question waits until the ruler lets it go, one after another in a fixed order: a page that hears two answers in another
 * order draws another number of times. With `wait` it is sent by itself after so many milliseconds, for time.mjs.
 */
export async function replay({ dist, recording, now, wait, difference = false }) {
  let files = filesOf(dist);
  /** Every file this browser may still have from before, by its own print. */
  const had = new Map();
  const told = [];
  const held = [];
  const missing = new Map();
  let visitor = false;
  const answerTo = (part) => {
    if (visitor && !/ \/api\/identity\/trpc\/auth\.refresh/.test(part) && recording.visitor[part]) return recording.visitor[part];
    if (visitor && / \/api\/identity\/trpc\/auth\.refresh/.test(part)) return recording.nobody;
    const found = recording.answers[part];
    if (found) return found;
    missing.set(part, (missing.get(part) ?? 0) + 1);
    return { status: 404, body: { error: { code: 'speed.not_recorded', message: part.slice(0, 200) } } };
  };
  const answer = (req, res) => {
    const url = new URL(req.url, 'http://x');
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (/^\/(api|__test-wallet-provider)\//.test(url.pathname)) {
        const { how, parts } = questionsOf(req.method, req.url, Buffer.concat(chunks).toString());
        const go = () => {
          const all = parts.map(answerTo);
          const bodies = all.map((one) => (one.at ? fresh(one.body, one.at, now()) : one.body));
          const body =
            how === 'together'
              ? { answers: all.map((one, i) => ({ status: one.status, body: bodies[i] })) }
              : how === 'batch'
                ? bodies
                : bodies[0];
          const status =
            how === 'together' ? 200 : how === 'batch' ? (new Set(all.map((x) => x.status)).size > 1 ? 207 : all[0].status) : all[0].status;
          const text = Buffer.from(JSON.stringify(body));
          const packed = zlib.brotliCompressSync(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
          told.push({ kind: 'answer', name: `${req.method} ${req.url}`, parts, raw: text.length, line: packed.length });
          const packs = wait !== undefined;
          res.writeHead(status, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            'content-length': packs ? packed.length : text.length,
            ...(packs && { 'content-encoding': 'br' }),
          });
          res.end(packs ? packed : text);
        };
        if (wait === undefined) held.push({ key: `${parts.join(' ')} ${req.url}`, go });
        else setTimeout(go, wait);
        return;
      }
      const name = files.has(url.pathname) && url.pathname !== '/' ? url.pathname : path.extname(url.pathname) ? null : '/index.html';
      const one = name && files.read(name);
      if (!one) return void res.writeHead(404).end();
      told.push({ kind: 'file', name, raw: one.raw, line: one.line });
      // Only where time is measured does it matter how much goes over the line.
      const packs = wait !== undefined && one.packed !== undefined;
      const lasting = /^\/(assets|coins|brand|voice)\//.test(name);
      if (difference && packs && /^\/assets\/.*\.(js|css)$/.test(name)) {
        // RFC 9842: the browser says which older file it has, and gets only what changed since.
        const print = createHash('sha256').update(one.body).digest('base64');
        had.set(`:${print}:`, one.body);
        const has = req.headers['available-dictionary'],
          old = had.get(has);
        const all = {
          'content-type': TYPES[path.extname(name)],
          'cache-control': 'public, max-age=31536000, immutable',
          vary: 'accept-encoding, available-dictionary',
          'use-as-dictionary': `match="${name.replace(/-(?:[\w-]{8}|[0-9a-f]{10})(\.\w+)$/, '-*$1')}"`,
        };
        if (old && /\bdcz\b/.test(req.headers['accept-encoding'] ?? '')) {
          // A real server has them ready since the update. Here the first of all openings waits for them.
          const body = (one.since ??= {})[has] ??= sinceThen(one.body, old);
          if (body.length < one.packed.length) {
            told.push({ kind: 'difference', name, line: body.length });
            return void res.writeHead(200, { ...all, 'content-encoding': 'dcz', 'content-length': body.length }).end(body);
          }
        }
        return void res.writeHead(200, { ...all, 'content-encoding': 'br', 'content-length': one.packed.length }).end(one.packed);
      }
      res.writeHead(200, {
        'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream',
        'content-length': packs ? one.packed.length : one.raw,
        ...(packs && { 'content-encoding': 'br' }),
        'cache-control': lasting ? 'public, max-age=31536000, immutable' : 'no-store',
      });
      // The real server lets this empty sheet trickle for seconds: it holds the film's last picture (src/app/boot.ts).
      if (wait !== undefined && name === '/hold.css') setTimeout(() => res.end(packs ? one.packed : one.body), 10_000);
      else res.end(packs ? one.packed : one.body);
    });
  };
  // Where time is measured, all files come over one connection side by side, as from the real server. With HTTP/1.1 only six at a time do, and whatever is
  // asked for after them waits for its turn.
  const own = wait === undefined ? null : ownKey();
  const server = own ? http2.createSecureServer({ ...own, allowHTTP1: true }, answer) : http.createServer(answer);
  const open = new Set();
  if (own) server.on('session', (one) => open.add(one.on('close', () => open.delete(one))));
  await new Promise((up) => server.listen(0, '127.0.0.1', up));
  return {
    origin: `${own ? 'https' : 'http'}://localhost:${server.address().port}`,
    told,
    held,
    missing,
    files,
    asVisitor: (is) => (visitor = is),
    /** A new version of the app takes the place of this one. */
    serve: (other) => (files = other),
    /** Lets the first of those that wait go. `false`: nobody waits. */
    letGo() {
      if (held.length === 0) return false;
      held.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      held.shift().go();
      return true;
    },
    close: () => new Promise((done) => (own ? open.forEach((one) => one.destroy()) : server.closeAllConnections(), server.close(done))),
  };
}

/** The live prices, from the recording: what each subscription hears first, and then one message after another when the ruler says so. */
export function livePrices(page, recording, now) {
  const at = new Map();
  let line = null;
  const keyOf = (c) => [c.ch, c.market ?? '', c.interval ?? ''].join('|');
  const say = (message) => {
    const said = structuredClone(message);
    if (said.ch === 'marks') said.data.at = now();
    line?.send(JSON.stringify(said));
  };
  const first = (key) => {
    at.set(key, 0);
    for (const message of recording.live[key]?.first ?? []) say(message);
  };
  return {
    ready: page.routeWebSocket(/\/ws\/stream/, (ws) => {
      line = ws;
      at.clear();
      ws.onMessage((raw) => {
        const asked = JSON.parse(String(raw));
        const keys = (asked.channels ?? []).map(keyOf);
        if (asked.op === 'subscribe') {
          const results = asked.channels.map((c, i) => ({ i, ...c, ...(c.market && { symbol: c.market }), ok: true }));
          ws.send(JSON.stringify({ op: 'ack', for: 'subscribe', id: asked.id, results, receivedAt: now(), sentAt: now() }));
          keys.forEach(first);
        } else if (asked.op === 'resync') keys.forEach(first);
        else if (asked.op === 'unsubscribe') keys.forEach((key) => at.delete(key));
      });
      ws.onClose(() => (line === ws ? (line = null) : undefined));
    }),
    /** The next message of every subscription of this kind. Says how many there were. */
    next(kind) {
      let said = 0;
      for (const key of [...at.keys()].sort()) {
        const message = key.startsWith(`${kind}|`) ? recording.live[key]?.next[at.get(key)] : undefined;
        if (!message) continue;
        at.set(key, at.get(key) + 1);
        say(message);
        said++;
      }
      return said;
    },
  };
}
