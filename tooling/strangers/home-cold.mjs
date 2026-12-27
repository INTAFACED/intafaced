#!/usr/bin/env node
// How long Home needs from nothing, on this machine's real Google Chrome: an empty browser opens the built app, which gets the public market answers of one
// morning after the time a server takes. Prints when the question, the first and the last of the big charts stand. TEST only: no account, no key, no order.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const [site, out, runs = '5'] = process.argv.slice(2),
  wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  answers = JSON.parse(fs.readFileSync(new URL('./home-answers.json', import.meta.url), 'utf8')),
  /** What the server itself needed for an answer, measured on the beta. */ SERVER_MS = 120,
  EXE =
    process.env.CHROME_EXE ??
    (process.platform === 'win32'
      ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
      : process.platform === 'darwin'
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        : 'google-chrome');
fs.mkdirSync(out, { recursive: true });
const TYPES = {
  js: 'text/javascript',
  css: 'text/css',
  html: 'text/html',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  woff2: 'font/woff2',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
};
const packed = new Map();
const missing = new Set();
const server = http.createServer((q, r) => {
  const url = new URL(q.url, 'http://x'),
    zip = (type, body, more = {}) => {
      const key = q.url;
      if (!packed.has(key)) packed.set(key, /woff2|webp/.test(type) ? body : zlib.gzipSync(body));
      r.writeHead(more.status ?? 200, {
        'content-type': type,
        ...(/woff2|webp/.test(type) ? {} : { 'content-encoding': 'gzip' }),
        'cache-control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      }).end(packed.get(key));
    };
  if (url.pathname.startsWith('/api/')) {
    const one = answers[url.pathname + (url.pathname.includes('candles') ? url.search : '')] ?? answers[url.pathname];
    if (!one) missing.add(url.pathname);
    return void setTimeout(
      () => (one ? zip(one.t, one.b, { status: one.s }) : r.writeHead(503, { 'content-type': 'application/json' }).end('{}')),
      SERVER_MS,
    );
  }
  const file = path.join(site, path.normalize(url.pathname)),
    there = !url.pathname.endsWith('/') && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(site, 'index.html');
  zip(TYPES[path.extname(there).slice(1)] ?? 'application/octet-stream', fs.readFileSync(there));
});
// The stream of prices opens and stays quiet: the prices of the first answer stand.
server.on('upgrade', (q, s) => {
  const accept = crypto
    .createHash('sha1')
    .update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  s.on('error', () => {});
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const HERE = `http://127.0.0.1:${server.address().port}`;

const WATCH = `(() => { if (location.protocol !== 'http:') return; const T = (window.__t = {}); let had = 0, n = 0; const see = (k, t) => { T[k] ??= Math.round(t); };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 90) (T.long ??= []).push(Math.round(e.startTime) + '+' + Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true });
  const go = (t) => { n++; const all = document.querySelectorAll('.tile canvas.small').length, drawn = document.querySelectorAll('.tile canvas.small[data-drawn]').length;
    if (document.querySelector('.ft-input input')) see('question', t); if (all) see('boxes', t); if (drawn) see('first', t); if (all && drawn === all) { see('last', t); T.big = all; }
    if ([...document.querySelectorAll('.movers canvas.small')].length) see('rows', t); T.frames = n; T.now = Math.round(t); if (t < 25000) requestAnimationFrame(go); }; requestAnimationFrame(go); })()`;

async function once(name, { latency, mbps, cpu, w, h }, start) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cold-')),
    p = spawn(
      EXE,
      [
        '--no-first-run',
        '--no-default-browser-check',
        '--remote-debugging-port=0',
        `--user-data-dir=${dir}`,
        '--window-position=0,0',
        `--window-size=${w},${h + 87}`,
        ...(process.env.CHROME_ARGS?.split(' ') ?? []),
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
  const url = await new Promise((go, no) => {
    let s = '';
    p.stderr.on('data', (d) => {
      s += d;
      const m = /DevTools listening on (ws:\S+)/.exec(s);
      if (m) go(m[1]);
    });
    setTimeout(() => no(new Error(`Chrome did not start: ${s.slice(-300)}`)), 40_000).unref();
  });
  const ws = new WebSocket(url),
    open = new Map();
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data),
      one = open.get(m.id);
    if (one) (open.delete(m.id), m.error ? one.no(new Error(m.error.message)) : one.go(m.result));
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((go, no) => {
      open.set(++id, { go, no });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const { targetInfos } = await send('Target.getTargets'),
    { sessionId: S } = await send('Target.attachToTarget', {
      targetId: targetInfos.find((x) => x.type === 'page').targetId,
      flatten: true,
    }),
    ask = async (x) =>
      (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true, userGesture: true }, S)).result?.value,
    until = async (x, ms) => {
      const a = Date.now();
      while (Date.now() - a < ms) {
        if (await ask(x).catch(() => false)) return Date.now() - a;
        await wait(20);
      }
      return null;
    };
  await send('Page.enable', {}, S);
  await send('Network.enable', {}, S);
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1.25, mobile: false }, S);
  await send(
    'Network.emulateNetworkConditions',
    { offline: false, latency, downloadThroughput: (mbps * 1e6) / 8, uploadThroughput: 2e6 },
    S,
  );
  if (cpu > 1) await send('Emulation.setCPUThrottlingRate', { rate: cpu }, S);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH }, S);
  const gpu = await ask(
    `(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g?.getExtension('WEBGL_debug_renderer_info'); return g ? g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER) : 'no webgl'; })()`,
  );
  await send('Page.navigate', { url: HERE + (start === 'home' ? '/home' : '/trade/futures') }, S);
  const DONE = `!!window.__t && window.__t.last !== undefined`;
  let words;
  if (start === 'home') {
    await until(DONE, 25_000);
    const t = (await ask('window.__t')) ?? {};
    words = t;
  } else {
    // The show's way: the desk first, some seconds there, then "Use my own trades".
    await until(`/Moving most/.test(document.body.innerText)`, 25_000);
    await wait(4000);
    words =
      await ask(`new Promise((go) => { const a = performance.now(), T = {}, see = (k) => (T[k] ??= Math.round(performance.now() - a)); const b = document.querySelector('.guestOwn'); if (!b) return go({ no: 'button' }); b.click();
      const look = () => { const all = [...document.querySelectorAll('.tile canvas.small')].filter((x) => x.getClientRects().length), drawn = all.filter((x) => x.hasAttribute('data-drawn')); const f = [...document.querySelectorAll('.ft-input input')].some((x) => x.getClientRects().length); if (f) see('question'); if (all.length) see('boxes'); if (drawn.length) see('first'); if (all.length && drawn.length === all.length) { see('last'); T.big = all.length; return go(T); } if (performance.now() - a > 20000) return go(T); requestAnimationFrame(look); }; look(); })`);
  }
  if (name.endsWith('1')) {
    const shot = await send('Page.captureScreenshot', { format: 'png' }, S).catch(() => null);
    if (shot) fs.writeFileSync(path.join(out, `${name.replace(/\W+/g, '-')}.png`), Buffer.from(shot.data, 'base64'));
  }
  await send('Browser.close').catch(() => {});
  await wait(400);
  p.kill();
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {}
  return { gpu, ...words };
}

const HOME = { latency: 40, mbps: 50, cpu: 1, w: 1710, h: 980 };
const ways = [
  ['cold Home', HOME, 'home'],
  ['cold Home, four times slower processor', { ...HOME, cpu: 4 }, 'home'],
  ['desk, then own trades', HOME, 'desk'],
];
console.log('COLD', os.cpus()[0]?.model, os.cpus().length, 'cores');
for (const [name, how, start] of ways) {
  const all = [];
  for (let i = 1; i <= +runs; i++) {
    const t = await Promise.race([once(`${name} ${i}`, how, start), wait(60_000).then(() => ({ no: 'answer in a minute' }))]).catch(
      (e) => ({ no: e.message }),
    );
    if (i === 1) console.log('COLD', name, '|', t.gpu);
    console.log('COLD', `  ${i}:`, JSON.stringify({ ...t, gpu: undefined }));
    all.push(t);
  }
  const mid = (k) =>
    all
      .map((x) => x[k])
      .filter((x) => x !== undefined)
      .sort((a, b) => a - b)
      .at(all.length >> 1);
  console.log(
    'COLD',
    `  middle of ${all.length}: question ${mid('question')} ms, first big chart ${mid('first')} ms, all ${mid('last')} ms`,
  );
}
if (missing.size) console.log('COLD no answer kept for', [...missing].join(' '));
process.exit(0);
