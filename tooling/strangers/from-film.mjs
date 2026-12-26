#!/usr/bin/env node
// Measures the way from a page on another address to the standing desk on this machine's real Google Chrome: from the press on, with nothing cached and then with
// everything cached. The practice stack's own front stands behind a small local door that speaks h2 and brotli, as a public front does.
import { execFileSync, spawn } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';

const APP = 'app.example',
  FILM = 'film.example';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const state = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8')),
  out = process.argv[2],
  front = new URL(state.customerUrl);
fs.mkdirSync(out, { recursive: true });
const { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    path.join(out, 'k.pem'),
    '-out',
    path.join(out, 'c.pem'),
    '-days',
    '2',
    '-subj',
    '/CN=app.example',
  ],
  {
    stdio: 'ignore',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  },
);
const [key, cert] = ['k.pem', 'c.pem'].map((f) => fs.readFileSync(path.join(out, f)));
const pin = createHash('sha256')
  .update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' }))
  .digest('base64');
for (const f of ['k.pem', 'c.pem']) fs.rmSync(path.join(out, f));

let slow = null,
  goal = '',
  late = true;
const squeezed = new Map();
const mine = (headers) => {
  const it = Object.fromEntries(Object.entries(headers).filter(([k]) => k[0] !== ':'));
  if (it.origin) it.origin = front.origin;
  if (it.referer) it.referer = front.href;
  return { ...it, host: front.host };
};
const door = http2.createSecureServer({ key, cert, allowHTTP1: true }, async (q, r) => {
  if ((q.headers[':authority'] ?? q.headers.host).startsWith(FILM)) {
    r.setHeader('content-type', 'text/html');
    return r.end(
      `<!doctype html><title>film</title><style>html,body{margin:0;height:100%;background:#0a5a2a}i{position:fixed;inset:0 auto auto 0;width:60px;height:60px;background:#000}</style><i id=k></i><script>addEventListener('click',(e)=>{k.style.background='#fff';pressed(performance.timeOrigin+e.timeStamp);location.href=${JSON.stringify(goal)}})</script>`,
    );
  }
  if (q.url === '/hold.css')
    return void setTimeout(() => (r.writeHead(late ? 200 : 404, { 'content-type': 'text/css' }), r.end()), late ? 3000 : 0);
  if (slow && slow.what.test(q.url) && !/\/assets\/(boot-|no-eval)/.test(q.url)) {
    if (slow.ms === null) return;
    await wait(slow.ms);
  }
  const ask = http.request(
    {
      host: front.hostname,
      port: front.port,
      method: q.method,
      path: q.url,
      headers: { ...mine(q.headers), 'accept-encoding': 'identity' },
    },
    (a) => {
      const type = a.headers['content-type'] ?? '',
        kept = q.url.startsWith('/assets/') && a.statusCode === 200,
        head = Object.fromEntries(
          Object.entries(a.headers).filter(([k]) => !['connection', 'transfer-encoding', 'keep-alive', 'content-length'].includes(k)),
        );
      if (kept) head['cache-control'] = 'public, max-age=31536000, immutable';
      if (!/javascript|css|json|html|svg/.test(type)) {
        r.writeHead(a.statusCode, head);
        return void a.pipe(r);
      }
      const parts = [];
      a.on('data', (d) => parts.push(d)).on('end', () => {
        const small =
          (kept && squeezed.get(q.url)) ||
          zlib.brotliCompressSync(Buffer.concat(parts), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
        if (kept) squeezed.set(q.url, small);
        r.writeHead(a.statusCode, { ...head, 'content-encoding': 'br' });
        r.end(small);
      });
    },
  );
  ask.on('error', () => r.destroy());
  q.pipe(ask);
});
door.on('upgrade', (q, s, head) => {
  const u = net.connect(+front.port, front.hostname, () => {
    u.write(
      `${q.method} ${q.url} HTTP/1.1\r\n${Object.entries(mine(q.headers))
        .map(([k, v]) => `${k}: ${v}\r\n`)
        .join('')}\r\n`,
    );
    u.write(head);
    u.pipe(s);
    s.pipe(u);
  });
  u.on('error', () => s.destroy());
  s.on('error', () => u.destroy());
});
await new Promise((ok) => door.listen(0, '127.0.0.1', ok));
const port = door.address().port;

const watch = () => {
  if (location.hostname === 'film.example') return;
  const m = (window.__m = {}),
    at = (n) => (m[n] ??= Math.round(performance.timeOrigin + performance.now()));
  const q = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length),
    says = (s, re) => q(s).some((e) => re.test(e.textContent));
  const rects = (window.__rects = () =>
    Object.fromEntries(
      q('.summit [data-box]').map((e) => {
        const r = e.getBoundingClientRect();
        return [e.dataset.box, [r.x, r.y, r.width, r.height].map(Math.round).join()];
      }),
    ));
  const see = () => {
    if (q('.waiting').length) at('loadingPicture');
    if (q('.summit .box .panel').length && q('.summit .orderForm input').length) (at('desk'), (window.__first ??= rects()));
    if (q('.ph .sh').length) at('desk');
    if (says('.summit .strip', /\d,\d{3}/) || says('.ph .sh', /\$\d+,\d{3}/)) at('price');
    if (says('.summit [data-box^=book]', /\d,\d{3}[\s\S]*\d,\d{3}/)) at('book');
    if (says('.summit', /Take over this trade/)) at('takeOver');
    if (!('chart' in m))
      for (const c of q('.summit [data-box=chart1] canvas, .ph .sh canvas')) {
        const x = c.getContext('2d');
        if (!x || !c.width) continue;
        const d = x.getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4 * 37) if (d[i + 3] > 200 && Math.abs(d[i] - d[i + 1]) > 90) n++;
        if (n > 12) at('chart');
      }
    if (performance.now() < 24000) requestAnimationFrame(see);
  };
  requestAnimationFrame(see);
  window.__shift = [];
  new PerformanceObserver((l) => {
    for (const e of l.getEntries())
      window.__shift.push([Math.round(performance.timeOrigin + e.startTime), Math.round(e.value * 1e4) / 1e4]);
  }).observe({ type: 'layout-shift', buffered: true });
};
const KEYS = ['head', 'who', 'lastFile', 'begins', 'fcp', 'desk', 'price', 'book', 'chart', 'takeOver', 'loadingPicture'];
async function cross({ page, cdp, shot }) {
  let pressed = 0;
  page.heard = (t) => void (pressed = t);
  await page.goto(`https://${FILM}/`);
  await wait(400);
  const frames = [];
  const seen = (f) => {
    frames.push([f.metadata.timestamp * 1000, f.data]);
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  };
  if (shot) {
    cdp.on('Page.screencastFrame', seen);
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 });
  }
  const { width, height } = page.viewportSize();
  await page.mouse.click(width / 2, height / 3);
  await page.waitForURL((u) => u.hostname === APP, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__m?.desk && window.__m?.price, null, { timeout: 25_000 }).catch(() => {});
  await wait(2500);
  const r = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0],
      abs = (t) => Math.round(performance.timeOrigin + t),
      a = performance.getEntriesByType('resource'),
      now = window.__rects(),
      was = window.__first ?? {};
    return {
      url: location.pathname + location.search,
      on: document.querySelector('.topbar nav [aria-pressed=true]')?.textContent,
      head: abs(n.responseStart),
      who: abs(a.find((x) => /auth\.refresh/.test(x.name))?.responseEnd ?? 0),
      lastFile: abs(
        Math.max(
          0,
          ...a.filter((x) => /page-desk[^/]*\.(js|css)$|page-phone[^/]*\.js$/.test(x.name) && x.startTime < 1500).map((x) => x.responseEnd),
        ),
      ),
      fcp: abs(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0),
      ...window.__m,
      kb: Math.round(a.reduce((s, x) => s + x.encodedBodySize, 0) / 1024),
      fetched: Math.round(a.reduce((s, x) => s + x.transferSize, 0) / 1024),
      moved: Object.keys(now)
        .filter((k) => was[k] && was[k] !== now[k])
        .map((k) => [k, was[k], now[k]]),
      shift: window.__shift,
    };
  });
  if (shot) {
    await cdp.send('Page.stopScreencast').catch(() => {});
    cdp.off('Page.screencastFrame', seen);
    for (const [t, d] of frames)
      fs.writeFileSync(
        path.join(out, `${shot}-${String(Math.max(0, Math.round(t - pressed))).padStart(5, '0')}.jpg`),
        Buffer.from(d, 'base64'),
      );
  }
  return Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k,
      typeof v === 'number' && v > 1e12 ? Math.round(v - pressed) : k === 'shift' ? v.map(([t, x]) => [Math.round(t - pressed), x]) : v,
    ]),
  );
}
const mid = (rows, k) => {
  const a = rows
    .map((r) => r[k])
    .filter((x) => typeof x === 'number')
    .sort((x, y) => x - y);
  return a[a.length >> 1];
};
const LINES = [
  ['a line of 50 Mbit and 40 ms', 40, 50],
  ['no line between', 0, 0],
  ['no line between, nothing held', 0, 0],
];
const launch = (width, height) =>
  chromium.launchPersistentContext('', {
    channel: 'chrome',
    headless: false,
    viewport: { width, height },
    ...(width < 600 ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
    ignoreDefaultArgs: ['--hide-scrollbars', '--disable-gpu'],
    args: [
      `--ignore-certificate-errors-spki-list=${pin}`,
      `--host-resolver-rules=MAP ${APP} 127.0.0.1:${port},MAP ${FILM} 127.0.0.1:${port}`,
      '--window-position=0,0',
      '--window-size=1536,900',
    ],
  });
let told = false,
  shown = 0;
const ready = async (ctx, mbit, rtt) => {
  const page = ctx.pages()[0] ?? (await ctx.newPage()),
    cdp = await ctx.newCDPSession(page);
  await page.exposeBinding('pressed', (_, t) => page.heard?.(t));
  await page.addInitScript(watch);
  if (!told) {
    told = true;
    console.log('WAY version', ctx.browser()?.version() ?? (await page.evaluate(() => navigator.userAgent)));
    page.on('framenavigated', (f) => console.log('WAY at', f.url().slice(0, 120)));
    page.on('requestfailed', (q) => console.log('WAY not fetched', q.url().slice(0, 100), q.failure()?.errorText));
    page.on('console', (m) => console.log('WAY said', m.text().slice(0, 200)));
    page.on('pageerror', (e) => console.log('WAY broke', String(e).slice(0, 200)));
  }
  await cdp.send('Network.enable');
  if (mbit)
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: rtt,
      downloadThroughput: (mbit * 1e6) / 8,
      uploadThroughput: 2.5e6,
    });
  return { page, cdp };
};

// The empty boxes that stand while the files are 5 s late, against the boxes of the desk that then comes.
const FILES = /^\/assets\//;
const CASES = [
  ['plain', '/', '', 1536, 730],
  ['layout1', '/', '&layout=1', 1366, 650],
  ['trading', '/', '&place=trading&layout=2', 1536, 730],
  ['focus', '/trade/futures', '&place=focus&layout=2', 1536, 730],
  ['flow', '/trade/futures', '&place=order&exit=target&layout=2', 1536, 730],
  ['flow-small', '/', '&layout=2', 1366, 650],
  ['arranged', '/trade/futures', '&place=order&layout=2', 1536, 730],
  ['home', '/', '&place=home', 1536, 730],
  ['wide', '/', '&place=charts', 2560, 1300],
  ['wide-trading', '/', '&place=trading', 2560, 1300],
];
const at = (page, what) =>
  page.evaluate(
    (s) =>
      [...document.querySelectorAll(s)]
        .filter((e) => e.getClientRects().length)
        .map((e) => {
          const r = e.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10);
        }),
    what,
  );
const run = async (cases) => {
  for (const [name, path_, words, width, height] of cases) {
    const ctx = await launch(width, height);
    try {
      const { page } = await ready(ctx, 0, 0);
      const there = `https://${APP}${path_}?from=film${words}`;
      if (name === 'arranged') {
        // Somebody who arranged a desk here before: they opened "Trading" by hand.
        slow = null;
        await page.goto(`https://${APP}/trade/futures`);
        await page.waitForFunction(() => window.__m?.price, null, { timeout: 40_000 });
        await page.keyboard.press('Alt+3');
        await wait(1500);
        console.log(
          'WAY kept',
          await page.evaluate(() =>
            Object.keys(localStorage)
              .filter((k) => /desk:boxes/.test(k))
              .join(),
          ),
        );
      }
      slow = { what: FILES, ms: 5000 };
      await page.goto(there, { waitUntil: 'commit' });
      await page.waitForSelector('#film-still', { state: 'attached', timeout: 20_000 });
      const still = await at(page, '#film-still rect.way');
      await wait(900);
      await page.screenshot({ path: path.join(out, `${name}-1.png`) });
      await page.waitForFunction(() => window.__m?.price || location.pathname === '/home', null, { timeout: 40_000 }).catch(() => {});
      await wait(2500);
      await page.screenshot({ path: path.join(out, `${name}-2.png`) });
      const boxes = await at(page, '.summit .box:not([hidden])');
      const far = boxes.map((b) => Math.min(...still.map((s) => Math.max(...b.map((n, i) => Math.abs(n - s[i]))))));
      console.log(
        `WAY ${name} ${width} still ${still.length} desk ${boxes.length} farthest ${Math.max(...far)} px, ${await page.evaluate(() => `${location.pathname} ${document.querySelector('.topbar nav [aria-pressed=true]')?.textContent} moved ${JSON.stringify(window.__shift)}`)}`,
      );
    } catch (why) {
      console.log(`WAY ${name} failed ${String(why).slice(0, 300)}`);
    }
    await ctx.close();
  }
};
// The one that needs quick files first has the door to itself.
await run(CASES.filter(([name]) => name === 'arranged'));
await Promise.all([0, 1].map((lane) => run(CASES.filter(([name]) => name !== 'arranged').filter((_, i) => i % 2 === lane))));
process.exit(0);
