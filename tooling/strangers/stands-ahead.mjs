#!/usr/bin/env node
// On this machine's real Google Chrome: somebody rests on a page of the same address, the desk opens out of sight, and one press turns the page. Prints when
// the first picture came, what stood in it and whether it answers; films the real screen once. Chrome is driven at its tab, because it opens no page in
// advance while a tool holds the page itself.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  out = process.argv[2],
  front = new URL(JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8')).customerUrl),
  win = process.platform === 'win32',
  say = (...words) => console.log('AHEAD', ...words);
fs.mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------- one address for the page before and the app
const GOAL = '/trade/futures?from=film&place=charts&exit=target&layout=2';
const FILM = `<!doctype html><title>film</title><style>html,body{margin:0;height:100%;background:#0a0b0c}a{position:fixed;width:1px;height:1px;opacity:0;pointer-events:none}</style><script>
const files = async () => { const page = await (await fetch('/trade/futures')).text(), names = new Set(page.match(/\\/assets\\/[\\w.-]+\\.(?:js|css|woff2)/g) || []);
  const boot = [...names].find((one) => /\\/boot-/.test(one)); if (boot) for (const one of (/\\bdesk:\\[([^\\]]*)\\]/.exec(await (await fetch(boot)).text())?.[1] ?? '').match(/\\/assets\\/[\\w.-]+/g) || []) names.add(one);
  for (const one of names) await fetch(one).then((r) => r.arrayBuffer()).catch(() => {}); return names.size; };
const rest = () => { const a = document.createElement('a'); a.className = 'to-the-desk'; a.href = '${GOAL}'; document.body.append(a); };
addEventListener('pageshow', (e) => { window.shown = e.persisted ? 'from memory' : 'loaded'; });
addEventListener('click', () => { sessionStorage.pressed = String(performance.timeOrigin + performance.now()); location.assign('${GOAL}'); });</script>`;
const mine = (headers) => ({
  ...headers,
  host: front.host,
  ...(headers.origin ? { origin: front.origin } : {}),
  ...(headers.referer ? { referer: front.href } : {}),
});
const door = http.createServer((q, r) => {
  if (q.url === '/film/')
    return void r.writeHead(200, { 'content-type': 'text/html', 'speculation-rules': '"/film/rules.json"' }).end(FILM);
  if (q.url === '/film/rules.json')
    return void r
      .writeHead(200, { 'content-type': 'application/speculationrules+json' })
      .end(JSON.stringify({ prerender: [{ where: { selector_matches: 'a.to-the-desk' }, eagerness: 'immediate' }] }));
  if (q.url === '/hold.css') return void setTimeout(() => r.writeHead(200, { 'content-type': 'text/css' }).end(), 3000);
  const ask = http.request({ host: front.hostname, port: front.port, method: q.method, path: q.url, headers: mine(q.headers) }, (a) => {
    const head = { ...a.headers };
    if (q.url.startsWith('/assets/') && a.statusCode === 200) head['cache-control'] = 'public, max-age=31536000, immutable';
    r.writeHead(a.statusCode, head);
    a.pipe(r);
  });
  ask.on('error', () => r.destroy());
  q.pipe(ask);
});
door.on('upgrade', (q, s, first) => {
  const u = net.connect(+front.port, front.hostname, () => {
    u.write(
      `${q.method} ${q.url} HTTP/1.1\r\n${Object.entries(mine(q.headers))
        .map(([k, v]) => `${k}: ${v}\r\n`)
        .join('')}\r\n`,
    );
    u.write(first);
    u.pipe(s).pipe(u);
  });
  u.on('error', () => s.destroy());
  s.on('error', () => u.destroy());
});
await new Promise((ok) => door.listen(0, '127.0.0.1', ok));
const HERE = `http://127.0.0.1:${door.address().port}`;

// ---------------------------------------------------------------- Chrome, as a person starts it
const EXE = process.env.CHROME_EXE
  ? process.env.CHROME_EXE
  : win
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
async function chrome(more = [], exe = EXE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahead-')),
    p = spawn(
      exe,
      [
        '--no-first-run',
        '--no-default-browser-check',
        '--remote-debugging-port=0',
        `--user-data-dir=${dir}`,
        '--window-position=0,0',
        '--window-size=1536,817',
        ...more,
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
    open = new Map(),
    pages = new Map();
  await new Promise((r) => (ws.onopen = r));
  let id = 0,
    front = null;
  const send = (method, params = {}, sessionId) =>
    new Promise((go, no) => {
      const n = ++id;
      open.set(n, { go, no });
      setTimeout(
        () => open.delete(n) && no(new Error(`no answer: ${method}`)),
        method === 'Runtime.evaluate' && !/files/.test(params.expression) ? 2500 : 20_000,
      ).unref();
      ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data),
      its = m.params?.targetInfo;
    if (m.id) {
      const one = open.get(m.id);
      open.delete(m.id);
      return void (m.error ? one?.no(new Error(m.error.message)) : one?.go(m.result));
    }
    if (m.method === 'Target.attachedToTarget' && its.type === 'page') {
      pages.set(its.targetId, m.params.sessionId);
      if (!its.subtype) front = m.params.sessionId;
    }
    if (m.method === 'Target.targetInfoChanged' && its.type === 'page' && !its.subtype && pages.has(its.targetId))
      front = pages.get(its.targetId);
    if (m.method === 'Target.detachedFromTarget') for (const [k, v] of pages) if (v === m.params.sessionId) pages.delete(k);
  };
  const { targetInfos } = await send('Target.getTargets', { filter: [{ type: 'tab' }] }),
    { sessionId: tab } = await send('Target.attachToTarget', { targetId: targetInfos[0].targetId, flatten: true });
  await send('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }] });
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'page' }] }, tab);
  const ask = async (x, on = () => front) => {
    for (let i = 0; i < 40; i++) {
      const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }, on()).catch(
        () => null,
      );
      if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      if (r) return r.result.value;
      await wait(25);
    }
  };
  while (!front) await wait(20);
  await send('Page.enable', {}, front);
  if (more.includes('--marks')) await send('Page.addScriptToEvaluateOnNewDocument', { source: MARKS }, front);
  return {
    version: (await send('Browser.getVersion')).product,
    ask,
    hidden: (x) => ask(x, () => [...pages.values()].filter((s) => s !== front).pop()),
    holds: () => pages.size > 1,
    go: (to) => send('Page.navigate', { url: to }, front),
    press: async (x, y) => {
      for (const type of ['mousePressed', 'mouseReleased'])
        await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, front).catch(() => {});
    },
    shot: async (name) => {
      const r = await send('Page.captureScreenshot', { format: 'png' }, front);
      fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(r.data, 'base64'));
    },
    async until(x, ms) {
      const from = Date.now();
      while (Date.now() - from < ms) {
        if (await ask(x).catch(() => false)) return Date.now() - from;
        await wait(20);
      }
      return null;
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await wait(700);
      p.kill();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    },
  };
}
const DESK = `(() => { const n = performance.getEntriesByType('navigation')[0], g = +sessionStorage.pressed, o = performance.timeOrigin, words = document.body.innerText,
  q = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length), drawn = (c) => { const x = c.getContext('2d'); if (!x || !c.width) return false; const d = x.getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 0; i < d.length; i += 148) if (d[i + 3] > 200 && Math.abs(d[i] - d[i + 1]) > 90) k++; return k > 12; };
  return { openedAhead: n.activationStart > 0, firstPicture: performance.getEntriesByType('paint').slice(0, 1).map((x) => Math.round(o + x.startTime - g))[0] ?? null, looked: Math.round(o + performance.now() - g), room: innerWidth + 'x' + innerHeight,
    boxes: q('.summit [data-box]').length, charts: q('.summit [data-box^=chart]').filter((b) => [...b.querySelectorAll('canvas')].some(drawn)).length, price: /\\d,\\d{3}/.test(q('.summit .strip')[0]?.textContent ?? ''), book: q('.summit [data-box^=book] .level').length, trade: /have no (?:stop|auto-sell)/.test(words), opening: /Opening/.test(words) }; })()`;
/** Notes in the page when each part of the desk is really there. */
const MARKS = `if (!/film/.test(location.pathname)) { const m = (window.__m = {}), at = (n) => { m[n] ??= Math.round(performance.now()); }, q = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length);
  const drawn = (c) => { const x = c.getContext('2d'); if (!x || !c.width) return false; const d = x.getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 0; i < d.length; i += 148) if (d[i + 3] > 200 && Math.abs(d[i] - d[i + 1]) > 90) k++; return k > 12; };
  const see = () => { if (document.readyState !== 'loading') { if (q('.summit [data-box]').length) at('boxes'); if (/\\d,\\d{3}/.test(q('.summit .strip')[0]?.textContent ?? '')) at('price'); if (q('.summit [data-box^=book] .level').length > 9) at('book'); if (/have no (?:stop|auto-sell)/.test(document.body?.innerText ?? '')) at('trade');
    if (!m.chart && q('.summit [data-box=chart1] canvas').some(drawn)) at('chart'); if (!m.all && m.chart) { const b = q('.summit [data-box^=chart]'); if (b.length && b.every((x) => [...x.querySelectorAll('canvas')].some(drawn))) at('all'); } }
    if (performance.now() < 9000 && !(m.all && m.trade && m.book && m.price)) setTimeout(see, 16); }; see();
  addEventListener('load', () => at('load')); addEventListener('DOMContentLoaded', () => at('dcl')); }`;
const LINE = `(() => { const o = performance.timeOrigin, g = +sessionStorage.pressed, n = performance.getEntriesByType('navigation')[0], off = Math.round(o - g), r = performance.getEntriesByType('resource');
  return { fromPress: off, html: Math.round(n.responseEnd), ...window.__m, paints: performance.getEntriesByType('paint').map((x) => Math.round(x.startTime)).join('/'), asked: r.filter((x) => /\\/api\\//.test(x.name)).slice(0, 12).map((x) => x.name.replace(/^.*\\/api\\//, '').slice(0, 44) + ' ' + Math.round(x.startTime) + '-' + Math.round(x.responseEnd)) }; })()`;
const PAINTED = `!/film/.test(location.pathname) && performance.getEntriesByType('paint').length > 0`;

/** Rests `hold` ms after the link stands, presses, and looks at the first picture and at the one two seconds later. */
async function cross(page, hold, name, plain = false) {
  await page.go(`${HERE}/film/`);
  await page.until(`location.pathname === '/film/' && typeof rest === 'function'`, 20_000);
  const files = await page.ask('files()');
  if (!plain) await page.ask('rest()');
  await wait(hold);
  const ahead = page.holds() ? await page.hidden(`/have no (?:stop|auto-sell)/.test(document.body.innerText)`).catch(() => null) : 'none';
  await page.press(400, 300);
  const painted = await page.until(PAINTED, 30_000);
  const first = painted === null ? null : await page.ask(DESK);
  if (name) await page.shot(`${name}-first`);
  await wait(2000);
  const then = await page.ask(DESK);
  if (name) await page.shot(`${name}-then`);
  return { files, hiddenDeskReady: ahead, first, then, ...(plain ? { line: await page.ask(LINE) } : {}) };
}
/** The whole screen as it is, not what the page thinks. */
function film(name) {
  if (!win) return async () => {};
  const p = spawn(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'gdigrab',
      '-framerate',
      '30',
      '-i',
      'desktop',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '20',
      path.join(out, `${name}.mkv`),
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  p.on('error', (e) => say('not filmed', e.message));
  return async () => {
    p.stdin.write('q');
    await Promise.race([new Promise((r) => p.on('close', r)), wait(8000)]);
  };
}

const short = (r) => JSON.stringify(r);
const BRAVE = win
  ? 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'
  : '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
// The ordinary way, for browsers that open nothing in advance: Brave, Safari, Firefox.
for (const [name, exe] of [['Chrome', EXE], ...(fs.existsSync(BRAVE) ? [['Brave', BRAVE]] : [])])
  for (let i = 0; i < 3; i++) {
    const page = await chrome(['--marks'], exe);
    try {
      if (!i) say(name, page.version);
      say(`${name} plain new browser`, short(await cross(page, 2500, i ? null : `plain-${name}`, true)));
      say(`${name} plain again`, short(await cross(page, 2500, null, true)));
      say(`${name} plain third`, short(await cross(page, 2500, null, true)));
    } catch (why) {
      say(`${name} plain failed`, String(why).slice(0, 300));
    }
    await page.close();
  }
process.exit(0);
