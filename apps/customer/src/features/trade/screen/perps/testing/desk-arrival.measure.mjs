import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import http2 from 'node:http2';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { DEMO_NOW, demoAnswer, demoPreferences } from '../../../../../../tests/demo-world/index.mjs';
import { startDemoNode } from '../../../../../../tests/demo-world/page.mjs';
import { installTestWallet } from '../../../../../../tests/real-app/test-wallet.mjs';
import { demoWalletKey } from '../../../../../../tests/demo-world/seed.mjs';

const dist = process.env.PERPS_FIT_DIST ?? path.join(os.tmpdir(), 'intafaced-perps-fit-dist');
const shots = process.env.PERPS_FIT_SHOTS;
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const RTT = 60, MBPS = 20, API_MS = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (row) => { console.log('MEASURE ' + JSON.stringify(row)); if (shots) fs.appendFileSync(path.join(shots, 'measure.jsonl'), JSON.stringify(row) + '\n'); };

const zipped = new Map();
let variant = 'on';
const ENGINE = /function (\w+)\((\w+)\)\{return \w+\(\(\)=>(import\(`\.\/lightweight-charts[^`]+`\)),\[\]\)\.catch\(\(\)=>\{\}\),\2\(\)\}/;
const swapped = new Set();
const varied = (raw) => {
  if (variant === 'on') return raw;
  const text = raw.toString('utf8');
  if (!ENGINE.test(text)) return raw;
  swapped.add(variant);
  return Buffer.from(text.replace(ENGINE, (_, name, load, engine) => variant === 'idle' ? `function ${name}(${load}){return requestIdleCallback(()=>{${engine}.catch(()=>{})}),${load}()}` : `function ${name}(${load}){return ${load}()}`));
};
function read(want) {
  let file = path.join(dist, want);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { if (/^\/(assets|coins|brand)\//.test(want)) return null; file = path.join(dist, 'index.html'); }
  const key = `${variant} ${file}`;
  if (!zipped.has(key)) { const plain = fs.readFileSync(file); const raw = /assets\/index-.*\.js$/.test(file) ? varied(plain) : plain; const text = /\.(js|css|html|svg|json)$/.test(file); zipped.set(key, { type: MIME[path.extname(file)] ?? 'application/octet-stream', body: text ? zlib.gzipSync(raw) : raw, text }); }
  return zipped.get(key);
}
const gate = { on: false, held: [], wave: 0, seen: [], arrivals: 0 };
const preferences = demoPreferences();
const pem = fs.mkdtempSync(path.join(os.tmpdir(), 'arrival-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${pem}/key.pem`, '-out', `${pem}/cert.pem`, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
const cert = fs.readFileSync(`${pem}/cert.pem`);
const spki = crypto.createHash('sha256').update(new crypto.X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
const server = http2.createSecureServer({ key: fs.readFileSync(`${pem}/key.pem`), cert, allowHTTP1: true });
server.on('request', (req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const url = 'http://x' + req.url;
    const u = new URL(url);
    const api = u.pathname.startsWith('/api/');
    const go = () => {
      if (res.destroyed) return 0;
      if (api) {
        const a = demoAnswer(url, req.method, body, { signedIn: true, now: DEMO_NOW, preferences, room: '/trade/futures' });
        const out = zlib.gzipSync(JSON.stringify(a?.json ?? { code: 'none' }));
        res.writeHead(a?.status ?? 503, { 'content-type': 'application/json', 'content-encoding': 'gzip', 'cache-control': 'no-store' }); res.end(out);
        return out.length;
      }
      const f = read(decodeURIComponent(u.pathname));
      if (!f) { res.writeHead(404); res.end(); return 0; }
      res.writeHead(200, { 'content-type': f.type, ...(f.text ? { 'content-encoding': 'gzip' } : {}), 'cache-control': u.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store' }); res.end(f.body);
      return f.body.length;
    };
    const name = u.pathname.replace('/assets/', '') + (api ? decodeURIComponent(u.search).slice(0, 90) : '');
    gate.arrivals += 1;
    if (gate.on) gate.held.push({ api, name, go });
    else if (api) setTimeout(go, API_MS);
    else go();
  });
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = `https://localhost:${server.address().port}`;
const node = await startDemoNode();
const chainId = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true })?.json?.chainId ?? null;
const browser = await chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${spki}`] });
const visitor = ([width, height]) => browser.newContext({ viewport: { width, height }, timezoneId: 'UTC', locale: 'en-US', colorScheme: 'dark', serviceWorkers: 'block' });

function chromes() {
  const parents = new Map();
  for (const pid of fs.readdirSync('/proc')) if (/^\d+$/.test(pid)) try { const t = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); parents.set(pid, t.slice(t.lastIndexOf(')') + 2).split(' ')[1]); } catch {}
  const own = new Set([String(process.pid)]);
  for (let grew = true; grew; ) { grew = false; for (const [pid, up] of parents) if (own.has(up) && !own.has(pid)) { own.add(pid); grew = true; } }
  own.delete(String(process.pid));
  return [...own];
}
const working = (pids) => { for (const pid of pids) try { for (const tid of fs.readdirSync(`/proc/${pid}/task`)) { const t = fs.readFileSync(`/proc/${pid}/task/${tid}/stat`, 'utf8'); if (/^[RD]/.test(t.slice(t.lastIndexOf(')') + 2))) return true; } } catch {} return false; };

async function open(context, paused) {
  const page = await context.newPage();
  if (paused) { await page.clock.install({ time: new Date(DEMO_NOW - 1000) }); await page.clock.pauseAt(new Date(DEMO_NOW)); }
  else await page.addInitScript((at) => {
    const Real = Date, from = performance.now();
    const at0 = () => at + performance.now() - from;
    window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(at0()); } static now() { return at0(); } };
  }, DEMO_NOW);
  await installTestWallet(page, { chainId, name: 'Demo Wallet', privateKey: demoWalletKey(), rpcUrl: node.url });
  await page.addInitScript((still) => {
    const now = still ? () => 1 : () => performance.now();
    Object.assign(window, { __first: null, __cls: [], __long: [], __ticket: null, __now: now, __outlineGone: 0 });
    let lib;
    Object.defineProperty(window, 'LightweightCharts', { configurable: true, get: () => lib, set: (given) => {
      lib = { ...given, createChart(el, o) { const c = given.createChart(el, o); const add = c.addSeries.bind(c); c.addSeries = (...a) => { const s = add(...a); const set = s.setData.bind(s); s.setData = (d) => { if (d?.length && s.seriesType() !== 'Histogram' && window.__first === null) window.__first = now(); return set(d); }; return s; }; return c; } };
    } });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__cls.push({ v: e.value, at: e.startTime, s: e.sources.map((x) => (x.node?.className?.toString?.() || x.node?.nodeName || '?').slice(0, 50)) }); }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true });
    window.__watch = () => new MutationObserver((_, o) => { if (document.querySelector('[data-testid="perps-ticket"] input:not([disabled])')) { window.__ticket = now(); o.disconnect(); } }).observe(document, { childList: true, subtree: true });
    window.__watch();
  }, paused);
  page.on('pageerror', (e) => console.log('PAGEERROR ' + String(e).slice(0, 200)));
  if (variant === 'off') await page.addInitScript(() => {
    const real = Storage.prototype.getItem;
    Storage.prototype.getItem = function (name) { return /trade\.desk\.(opening|outline)/.test(name) ? null : real.call(this, name); };
  });
  await page.routeWebSocket(/\/ws(\/|$)/, (ws) => ws.close({ code: 1011 }));
  return page;
}
const kb = (rows) => Math.round(rows.reduce((a, r) => a + r.bytes, 0) / 1024);
const LOOK = () => ({ first: window.__first, ticket: !!document.querySelector('[data-testid="perps-ticket"] input:not([disabled])'), cls: window.__cls });

async function waves(page, label, size) {
  gate.seen = []; gate.wave = 0;
  let first = null, ticket = null;
  const cdp = await page.context().newCDPSession(page);
  const until = Date.now() + 60_000;
  while (gate.held.length === 0 && Date.now() < until) await sleep(20);
  while (Date.now() < until && gate.wave < 20) {
    if (gate.wave > 0) {
      let calm = 0;
      while (calm < 3 && Date.now() < until) {
        const n = gate.arrivals;
        await page.clock.runFor(16).catch(() => sleep(50));
        const pids = chromes();
        let still = 0; while (still < 5 && Date.now() < until) { await sleep(10); still = working(pids) ? 0 : still + 1; }
        calm = gate.arrivals === n ? calm + 1 : 0;
      }
      const now = await page.evaluate(LOOK).catch(() => ({}));
      if (now.ticket && ticket === null) ticket = gate.wave;
      if (now.first != null && first === null) first = gate.wave;
      const shot = shots && (await Promise.race([cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }).catch(() => null), sleep(5000)]));
      if (shot) fs.writeFileSync(path.join(shots, `${label}-w${gate.wave}.jpg`), Buffer.from(shot.data, 'base64'));
      if (first !== null && ticket !== null) break;
      if (gate.held.length === 0) { let n = 0; while (gate.held.length === 0 && n++ < (first === null ? 250 : 60)) { await page.clock.runFor(50).catch(() => {}); await sleep(60); } if (gate.held.length === 0) break; gate.seen.push({ wave: gate.wave, name: `(timers ran ${n * 100} ms)`, bytes: 0, timer: true }); }
    }
    const batch = gate.held; gate.held = []; gate.wave += 1;
    for (const one of batch) gate.seen.push({ wave: gate.wave, api: one.api, name: one.name, bytes: one.go() });
  }
  const before = gate.seen.filter((r) => !r.timer && r.wave <= (first ?? 99));
  const api = before.filter((r) => r.api);
  const { cls = [] } = await page.evaluate(LOOK).catch(() => ({}));
  const asked = api.reduce((m, r) => m.set(r.name, (m.get(r.name) ?? 0) + 1), new Map());
  say({ kind: 'waves', label, size: size.join('x'), candleWave: first, ticketWave: ticket, requests: before.length, reads: api.length, twice: [...asked].filter(([, n]) => n > 1).map(([n]) => n), codeKB: kb(before.filter((r) => !r.api)), apiKB: kb(api), cls: Math.round(cls.reduce((a, c) => a + c.v, 0) * 1e4) / 1e4, shifts: cls.filter((c) => c.v > 0.0005).map((c) => `${c.v.toFixed(4)} ${c.s.join('|')}`) });
  for (let w = 1; w <= gate.wave; w += 1) { const own = gate.seen.filter((r) => r.wave === w); say({ kind: 'wave', label, w, n: own.length, kb: kb(own), names: own.sort((a, b) => Number(b.api ?? 0) - Number(a.api ?? 0)).slice(0, 40).map((r) => r.name) }); }
}
const letGo = () => { gate.on = false; gate.held.splice(0).forEach((one) => one.go()); };
const go = (page, to) => page.evaluate((href) => { history.pushState(null, '', href); dispatchEvent(new PopStateEvent('popstate')); }, to);

export async function countSteps(size) {
  const context = await visitor(size);
  for (const label of ['first', 'return']) {
    gate.on = true;
    const page = await open(context, true);
    void page.goto(origin + '/trade/futures', { waitUntil: 'commit' }).catch(() => {});
    await waves(page, label, size);
    letGo();
    for (let i = 0; i < 20; i += 1) { await page.clock.runFor(100).catch(() => {}); await sleep(50); }
    if (label === 'return') {
      await go(page, '/trade/convert');
      for (let i = 0; i < 20; i += 1) { await page.clock.runFor(100).catch(() => {}); await sleep(50); }
      await page.evaluate(() => { window.__first = null; window.__cls = []; });
      gate.on = true;
      await go(page, '/trade/futures');
      await waves(page, 'arrive', size);
      letGo();
    }
    await page.goto('about:blank').catch(() => {});
    await page.close();
  }
  await context.close();
}

const middle = (rows, k) => { const s = rows.map((r) => r[k]).filter((x) => x != null).sort((a, b) => a - b); return s.length ? { mid: Math.round(s[Math.floor((s.length - 1) / 2)] * 1e4) / 1e4, low: Math.round(s[0] * 1e4) / 1e4, high: Math.round(s.at(-1) * 1e4) / 1e4, n: s.length } : null; };
async function visit(context) {
  const page = await open(context, false);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable'); await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
  const cpu = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.filter((m) => m.name === 'TaskDuration').map((m) => ['Task', Math.round(m.value * 1000)]));
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: RTT, downloadThroughput: (MBPS * 1e6) / 8, uploadThroughput: (MBPS * 1e6) / 8 });
  const ready = () => page.waitForFunction(() => window.__first !== null && window.__ticket !== null, null, { timeout: 25000 }).catch(() => {});
  const result = () => page.evaluate(() => ({ first: window.__first, ticket: window.__ticket, long: window.__long.length, blocked: window.__long.reduce((a, d) => a + d - 50, 0), cls: window.__cls.reduce((a, c) => a + c.v, 0) }));
  await page.goto(origin + '/trade/futures', { waitUntil: 'commit' });
  await ready();
  await sleep(300);
  const loaded = { ...(await result()), ...(await cpu()) };
  await go(page, '/trade/convert');
  await page.locator('[data-testid="perps-ticket"]').waitFor({ state: 'detached' });
  await sleep(300);
  const from = await page.evaluate(() => { Object.assign(window, { __first: null, __ticket: null, __cls: [], __long: [] }); window.__watch(); const at = window.__now(); history.pushState(null, '', '/trade/futures'); dispatchEvent(new PopStateEvent('popstate')); return at; });
  await ready();
  await sleep(300);
  const back = await result();
  await page.goto('about:blank').catch(() => {});
  await page.close();
  return { loaded, back: { ...back, first: back.first && back.first - from, ticket: back.ticket && back.ticket - from } };
}
export async function timeVariants(size, times) {
  const rows = {};
  const keep = (label, r) => (rows[label] ??= []).push(r);
  for (let i = 0; i < times; i += 1)
    for (const one of i % 2 ? ['on', 'idle', 'off'] : ['off', 'idle', 'on']) {
      variant = one;
      const context = await visitor(size);
      keep(`${one} first`, (await visit(context)).loaded);
      const again = await visit(context);
      keep(`${one} return`, again.loaded);
      keep(`${one} arrive`, again.back);
      await context.close();
    }
  for (const [label, all] of Object.entries(rows))
    say({ kind: 'time', label, size: size.join('x'), candleMs: middle(all, 'first'), ticketMs: middle(all, 'ticket'), blockedMs: middle(all, 'blocked'), cls: middle(all, 'cls'), taskMs: middle(all, 'Task') });
  say({ kind: 'swapped', in: [...swapped] });
}
export async function finish() { await browser.close(); await node.close(); server.close(); }
