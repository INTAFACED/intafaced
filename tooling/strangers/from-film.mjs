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

let goal = '',
  late = true;
const squeezed = new Map();
const mine = (headers) => {
  const it = Object.fromEntries(Object.entries(headers).filter(([k]) => k[0] !== ':'));
  if (it.origin) it.origin = front.origin;
  if (it.referer) it.referer = front.href;
  return { ...it, host: front.host };
};
const door = http2.createSecureServer({ key, cert, allowHTTP1: true }, (q, r) => {
  if ((q.headers[':authority'] ?? q.headers.host).startsWith(FILM)) {
    r.setHeader('content-type', 'text/html');
    return r.end(
      `<!doctype html><title>film</title><style>html,body{margin:0;height:100%;background:#0a5a2a}i{position:fixed;inset:0 auto auto 0;width:60px;height:60px;background:#000}</style><i id=k></i><script>addEventListener('click',(e)=>{k.style.background='#fff';pressed(performance.timeOrigin+e.timeStamp);location.href=${JSON.stringify(goal)}})</script>`,
    );
  }
  if (q.url === '/hold.css')
    return void setTimeout(() => (r.writeHead(late ? 200 : 404, { 'content-type': 'text/css' }), r.end()), late ? 3000 : 0);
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
    if (performance.now() < 15000) requestAnimationFrame(see);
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
// What the real screen shows, not what the page thinks: the whole screen, filmed.
const film = (name) => {
  const file = path.join(out, `${name}.mkv`),
    from =
      process.platform === 'win32'
        ? ['-f', 'gdigrab', '-framerate', '30', '-i', 'desktop']
        : ['-f', 'avfoundation', '-framerate', '30', '-i', 'Capture screen 0:none'];
  const p = spawn(
    'ffmpeg',
    ['-y', '-loglevel', 'error', ...from, '-vf', 'scale=iw/2:-2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', file],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  let bad = null;
  p.on('error', (e) => (bad = e));
  return async () => {
    if (bad) return console.log(`WAY ${name} not filmed ${bad.message}`);
    p.stdin.write('q');
    await Promise.race([new Promise((r) => p.on('close', r)), wait(8000)]);
  };
};
goal = `https://${APP}/trade/futures?from=film&place=order&exit=target&layout=2`;
if (process.platform === 'win32')
  for (const [width, height] of [
    [1536, 730],
    [390, 844],
  ]) {
    goal = `https://${APP}/trade/futures?from=film&place=order&exit=target&layout=2`;
    const ctx = await launch(width, height);
    try {
      const it = await ready(ctx, 50, 40);
      for (const what of ['cold', 'warm']) {
        const cut = film(`screen-${width}-${what}`);
        await wait(1500);
        console.log(`WAY ${width} filmed ${what} ${JSON.stringify(await cross({ ...it, shot: null }))}`);
        await cut();
      }
    } catch (why) {
      console.log(`WAY ${width} filmed failed ${String(why).slice(0, 300)}`);
    }
    await ctx.close();
  }
for (const [line, rtt, mbit] of LINES)
  for (const [width, height, rounds] of [
    [1536, 730, 3],
    [390, 844, 3],
  ]) {
    late = !/nothing held/.test(line);
    const cold = [],
      warm = [];
    for (let i = 0; i < rounds; i++) {
      const ctx = await launch(width, height);
      try {
        const it = await ready(ctx, mbit, rtt);
        cold.push(await cross({ ...it, shot: i === 1 && mbit ? `${width}-cold` : null }));
        console.log(`WAY ${width} cold ${line} ${i + 1} ${JSON.stringify(cold.at(-1))}`);
        await cross({ ...it, shot: null });
        warm.push(await cross({ ...it, shot: null }));
        if (!i) console.log(`WAY ${width} warm ${line} ${i + 1} ${JSON.stringify(warm.at(-1))}`);
        if (!i) await it.page.screenshot({ path: path.join(out, `${width}-end-${mbit}.png`) });
      } catch (why) {
        console.log(`WAY ${width} ${line} ${i + 1} failed at ${ctx.pages()[0]?.url()} ${String(why).slice(0, 200)}`);
        if (process.platform === 'darwin' && shown++ < 3) execFileSync('screencapture', ['-x', path.join(out, `failed-${shown}.png`)]);
      }
      await ctx.close();
    }
    for (const [what, rows] of [
      ['cold', cold.slice(rounds > 3 ? 1 : 0)],
      ['warm', warm],
    ])
      console.log(`WAY ${width} ${what} MIDDLE ${line} ${JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, mid(rows, k)])))}`);
  }
process.exit(0);
