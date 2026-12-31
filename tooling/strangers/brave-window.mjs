// Why is a panel in its own window sometimes undressed? Real headed Brave on Windows, local TEST services, one throwaway account.
// Every way starts Brave anew and changes one thing. What the new window loads is read from the desk that opened it.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const { customerUrl, venueUrl, outboxPath } = JSON.parse(
  fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'),
);
assert.equal(process.platform, 'win32');
assert.ok(process.env.WINDOWS_BRAVE);
for (const url of [customerUrl, venueUrl]) assert.ok(['localhost', '127.0.0.1'].includes(new URL(url).hostname));
const report = (what, record = {}) => console.log('[window]', what, JSON.stringify(record));
const digest = (body) => createHash('sha256').update(body).digest('hex');
const DESK = customerUrl + '/trade/futures?from=film&layout=pro&place=positions';
const MACHINE = Number(process.argv[2] ?? 0);
const OPENS = 2;
const shots = path.join(process.env.RUNNER_TEMP, 'window-shots');
fs.mkdirSync(shots, { recursive: true });
const signedIn = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'window-profile-'));
/** A sign-in can be renewed once only, so the ways take turns with this one profile. The plain starts get one of their own. */
const own = (from) => {
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'window-own-'));
  if (from) fs.cpSync(from, dir, { recursive: true });
  return answered(dir);
};
function answered(dir) {
  // Brave's first notice would push the page down under the mouse. Here somebody has answered it before.
  const file = path.join(dir, 'Local State');
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  state.brave = { ...state.brave, p3a: { ...state.brave?.p3a, enabled: false, notice_acknowledged: true } };
  fs.writeFileSync(file, JSON.stringify(state));
  return dir;
}
answered(signedIn);
const flags = (profile) => [
  '--user-data-dir=' + profile,
  '--no-first-run',
  '--no-default-browser-check',
  '--window-position=0,0',
  '--window-size=1720,1040',
];

const root = fs.mkdtempSync(path.join(os.homedir(), 'window-builds-'));
const choice = path.join(process.env.LOCAL_STACK_STATE, 'customer-dist.json');
const builds = {};
for (const arm of ['base', 'candidate']) {
  const dir = path.join(root, arm);
  fs.cpSync(arm + '-dist', dir, { recursive: true });
  builds[arm] = { dir, hash: digest(fs.readFileSync(path.join(dir, 'index.html'))) };
}
assert.notEqual(builds.base.hash, builds.candidate.hash);

// ---------------------------------------------------------------- the account
const who = {
  email: 'target-' + randomBytes(8).toString('hex') + '@local-test.invalid',
  password: 'TEST-' + randomBytes(12).toString('base64url') + '-9a',
};
async function code() {
  for (let i = 0; i < 100; i++, await wait(400)) {
    const line =
      fs.existsSync(outboxPath) &&
      fs
        .readFileSync(outboxPath, 'utf8')
        .split('\n')
        .reverse()
        .find((l) => l.includes(who.email));
    if (!line) continue;
    // The mailbox writes some mails as JSON and some as a plain line.
    let text = line;
    try {
      const m = JSON.parse(line);
      text = [m.subject, m.text, m.html, m.code].join(' ');
    } catch {}
    const found = /\b(\d{6})\b/.exec(text);
    if (found) return found[1];
  }
  throw new Error('no local code');
}
async function venue(route, owner) {
  const ask = async (to, body) => {
    const res = await fetch(venueUrl + to, {
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    assert.ok(res.ok);
    return res.json();
  };
  const info = await ask('/venue');
  assert.ok(info.label === 'TEST' && info.venue.practice === true);
  return (await ask(route, { account: { venueId: info.venue.id, owner: owner.toLowerCase(), subAccount: null } })).value;
}
let wallet;
const holdings = async () => ({
  free: (await venue('/balances', wallet)).find((b) => String(b.asset).startsWith('USDC'))?.free ?? null,
  positions: (await venue('/positions', wallet)).length,
  orders: (await venue('/open-orders', wallet)).length,
});
async function enroll(page) {
  page.on('response', async (res) => {
    if (!/embeddedWallet\.(status|create)(\?|$)/.test(res.url()) || !res.ok()) return;
    const body = await res.json().catch(() => null);
    wallet = (Array.isArray(body) ? body[0] : body)?.result?.data?.wallet?.address ?? wallet;
  });
  const field = (name) => page.getByLabel(name, { exact: true });
  await page.goto(customerUrl + '/register');
  await field('Email').fill(who.email);
  await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
  await field('The 6 digits').fill(await code());
  await field('Full name, as on your papers').fill('TEST Windows Replay');
  await field('Born: day month year').fill('14061992');
  await field('Nationality').selectOption('DE');
  await field('Country you live in').selectOption('DE');
  await page.getByRole('radio', { name: 'No', exact: true }).check();
  await field('Choose a password').fill(who.password);
  await page.getByRole('button', { name: 'Open my account', exact: true }).click();
  await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45000 });
  for (let i = 0; i < 90; i++, await wait(500)) if (wallet && Number((await holdings()).free) > 0) return;
  throw new Error('no practice money');
}

// ---------------------------------------------------------------- run inside the desk
/** Listens at the new window's own style links. They are all in place before this microtask runs. */
function watchWindows() {
  const real = window.open.bind(window);
  window.open = (...a) => {
    const win = real(...a),
      from = performance.now(),
      o = (window.own = { win, events: {}, links: 0 });
    queueMicrotask(() => {
      const links = [...win.document.querySelectorAll('link[rel=stylesheet]')];
      o.links = links.length;
      for (const l of links)
        for (const type of ['load', 'error'])
          l.addEventListener(type, () => (o.events[type] ??= []).push(Math.round(performance.now() - from)));
    });
    return win;
  };
}
function look() {
  const { win, events, links } = window.own ?? {};
  if (!win || win.closed) return { gone: true };
  const doc = win.document,
    all = [...doc.querySelectorAll('link[rel=stylesheet]')],
    row = doc.querySelector('.watchrow');
  return {
    dressed: !!row && win.getComputedStyle(row).display !== 'block' && all.every((l) => l.sheet),
    signedIn: !!document.querySelector('.topbar [data-goes=account]'),
    row: row && win.getComputedStyle(row).display,
    links,
    loaded: all.filter((l) => l.sheet).length,
    loadEvents: events.load?.length ?? 0,
    errorEvents: events.error?.length ?? 0,
    lastMs: Math.max(0, ...Object.values(events).flat()),
    asked: win.performance.getEntriesByType('resource').filter((e) => /\.css/.test(e.name)).length,
    state: doc.readyState + ' ' + doc.visibilityState,
  };
}
const ready = () =>
  !document.querySelector('#desk-frame') &&
  !!document.querySelector('[data-menu="watchlist1"]') &&
  /\d/.test(document.querySelector('[data-box=chart1] .ohlc b')?.textContent ?? '');

const results = [];
const note = (way, record) => {
  results.push({ way, ...record });
  report(record.dressed ? 'dressed' : 'BARE', { way, ...record });
};
const serve = (arm) => fs.writeFileSync(choice, JSON.stringify({ path: builds[arm].dir }));

// ---------------------------------------------------------------- the ways
const start = (profile = signedIn) =>
  chromium.launchPersistentContext(profile, {
    executablePath: process.env.WINDOWS_BRAVE,
    headless: false,
    ignoreDefaultArgs: true,
    viewport: null,
    timeout: 30000,
    args: ['--remote-debugging-pipe', ...flags(profile), 'about:blank'],
  });
async function desk(page, arm) {
  serve(arm);
  const res = await page.goto(DESK, { waitUntil: 'domcontentloaded' });
  assert.equal(digest(await res.body()), builds[arm].hash, 'the wrong build was served');
  await page.waitForFunction(ready, null, { timeout: 30000 }).catch(async (e) => {
    report('NOT READY', {
      url: page.url().replace(customerUrl, ''),
      ...(await page.evaluate(() => ({
        account: !!document.querySelector('.topbar [data-goes=account]'),
        frame: !!document.querySelector('#desk-frame'),
        menu: !!document.querySelector('[data-menu="watchlist1"]'),
        chart: document.querySelector('[data-box=chart1] .ohlc')?.textContent ?? null,
        state: document.visibilityState,
      }))),
    });
    throw e;
  });
  await wait(1500);
  await page.evaluate(watchWindows);
}
const picture = (page, name, mask = true) =>
  page.screenshot({ path: path.join(shots, name + '.png'), ...(mask ? { mask: [page.locator('.topbar')], maskColor: '#222' } : {}) });
const ORDER = /\/venue\/(session\/start|prepare|submit)(\?|$)/;

/** With Playwright, as the Search proof was. `arms` is the order of builds in one Brave. */
async function played(way, { arms = ['candidate', 'candidate'], guard = 'page', main = false, own = false, late = false, search = false }) {
  const context = await start();
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    page.setDefaultTimeout(15000);
    if (guard === 'page') await page.route(ORDER, (r) => r.abort());
    if (guard === 'context') await context.route(ORDER, (r) => r.abort());
    for (const [i, arm] of arms.entries()) {
      await desk(page, arm);
      if (search) {
        // The proof took its pictures of the desk while Search stood open.
        await page.keyboard.press('Control+k');
        await page.locator('dialog[open] .cmdPanel input[role=combobox]:focus').waitFor({ timeout: 8000 });
        await page.keyboard.type('alert 1800', { delay: 45 });
        await wait(700);
      }
      if (main) await picture(page, `${way}-${i}-desk`, main === 'mask');
      for (let k = 0; search && k < 4 && (await page.locator('dialog[open]').count()); k++, await wait(150))
        await page.keyboard.press('Escape');
      await page.locator('[data-menu="watchlist1"]:visible').first().click();
      const opened = page.waitForEvent('popup', { timeout: 10000 });
      await page
        .locator('.deskPop:popover-open')
        .getByRole('button', { name: /^Own window/ })
        .click();
      const list = await opened;
      const failed = [];
      list.on('requestfailed', (r) => failed.push(r.failure()?.errorText));
      if (own) {
        await wait(own === 'at once' ? 0 : 1500);
        await picture(list, `${way}-${i}-own`, false);
      }
      await wait(3000);
      const seen = await page.evaluate(look);
      let after;
      if (late) {
        await picture(list, `${way}-${i}-late`, false);
        await wait(1500);
        after = (await page.evaluate(look)).loaded;
      }
      note(way, { arm, open: i + 1, ...seen, failed: [...new Set(failed)], ...(late ? { loadedAfterPicture: after } : {}) });
      await list.close().catch(() => {});
    }
  } finally {
    await context.close().catch(() => {});
  }
}

/** One plain line to the desk only. Nothing is attached to the new window, nothing is intercepted. */
async function line(way, { shot = false, noCache = false }) {
  serve('candidate');
  const port = 9333;
  const brave = spawn(process.env.WINDOWS_BRAVE, [...flags(signedIn), '--remote-debugging-port=' + port, DESK], { stdio: 'ignore' });
  let ws;
  try {
    let target;
    for (let i = 0; i < 60 && !target; i++, await wait(500))
      target = (
        await fetch(`http://127.0.0.1:${port}/json/list`)
          .then((r) => r.json())
          .catch(() => [])
      ).find((t) => t.type === 'page' && t.url.startsWith(customerUrl));
    assert.ok(target, 'no desk');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await once(ws, 'open');
    let n = 0;
    const waiting = new Map();
    ws.addEventListener('message', (m) => {
      const d = JSON.parse(m.data);
      waiting.get(d.id)?.(d.result ?? d);
    });
    const send = (method, params = {}) =>
      new Promise((done) => {
        waiting.set(++n, done);
        ws.send(JSON.stringify({ id: n, method, params }));
      });
    const run = async (fn, userGesture = false) =>
      (await send('Runtime.evaluate', { expression: `(${fn})()`, userGesture, returnByValue: true })).result?.value;
    if (noCache) {
      await send('Network.enable');
      await send('Network.setCacheDisabled', { cacheDisabled: true });
    }
    for (let i = 0; i < OPENS; i++) {
      if (i) {
        await send('Page.navigate', { url: DESK });
        await wait(1500);
      }
      for (let j = 0; j < 90 && !(await run(ready)); j++) await wait(500);
      await wait(1500);
      await run(watchWindows);
      if (shot) await send('Page.captureScreenshot', { format: 'png' });
      await run(() => document.querySelector('[data-menu="watchlist1"]').click(), true);
      await wait(400);
      await run(
        () =>
          [...document.querySelectorAll('.deskPop:popover-open button')].find((b) => b.innerText.trim().startsWith('Own window')).click(),
        true,
      );
      await wait(3000);
      note(way, { arm: 'candidate', open: i + 1, ...(await run(look)) });
      await run(() => window.own.win.close());
      await wait(500);
    }
    await send('Browser.close');
  } finally {
    ws?.close();
    await wait(1000);
    brave.kill();
    await wait(1000);
  }
}

/** Nothing attached at all: Brave as a trader starts it, a Windows mouse, and a picture Windows takes of the front window. */
async function trader(way, spots, profile = own()) {
  serve('candidate');
  const brave = spawn(process.env.WINDOWS_BRAVE, [...flags(profile), DESK], { stdio: 'ignore' });
  try {
    await wait(10000);
    const file = path.join(shots, way + '.png');
    const ps = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$ErrorActionPreference='Stop'
        Add-Type -AssemblyName System.Drawing
        Add-Type -Name W -Namespace T -MemberDefinition '
          public struct R { public int l, t, r, b; }
          [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
          [System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr w, System.Text.StringBuilder s, int n);
          [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr w, out R r);
          [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr w, int c);
          [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
          [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.IntPtr e);'
        function Press($x,$y) { [void][T.W]::SetCursorPos($x,$y); Start-Sleep -Milliseconds 250; [T.W]::mouse_event(2,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 60; [T.W]::mouse_event(4,0,0,0,[IntPtr]::Zero) }
        # The machine's own console may lie in front of Brave.
        for ($i=0;$i -lt 5;$i++) { $w=[T.W]::GetForegroundWindow(); $s=New-Object System.Text.StringBuilder 200; [void][T.W]::GetWindowText($w,$s,200); if ($s.ToString() -match 'Brave') { break }; [void][T.W]::ShowWindow($w,6); Start-Sleep -Milliseconds 500 }
        # Brave's first notice stands as a white bar over the page. A person closes it.
        $p=New-Object System.Drawing.Bitmap 1,1; $q=[System.Drawing.Graphics]::FromImage($p); $q.CopyFromScreen(300,109,0,0,$p.Size)
        if ($p.GetPixel(0,0).R -gt 200) { Press 1157 109; Start-Sleep -Milliseconds 1200 }
        Press ${spots.menu[0]} ${spots.menu[1]}
        Start-Sleep -Milliseconds 900
        Press ${spots.own[0]} ${spots.own[1]}
        Start-Sleep -Seconds 4
        $w=[T.W]::GetForegroundWindow(); $s=New-Object System.Text.StringBuilder 200; [void][T.W]::GetWindowText($w,$s,200)
        $r=New-Object T.W+R; [void][T.W]::GetWindowRect($w,[ref]$r)
        $b=New-Object System.Drawing.Bitmap ($r.r-$r.l),($r.b-$r.t); $g=[System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($r.l,$r.t,0,0,$b.Size)
        $b.Save('${file}')
        $c=@{}; for($y=90;$y -lt $b.Height-20;$y+=7){for($x=20;$x -lt $b.Width-20;$x+=7){$k=$b.GetPixel($x,$y).ToString();$c[$k]=1+$c[$k]}}
        $top=($c.GetEnumerator()|Sort-Object Value -Descending|Select-Object -First 1).Key
        Write-Output (@{title=$s.ToString();size=@($b.Width,$b.Height);colours=$c.Count;most=$top}|ConvertTo-Json -Compress)`,
      ],
      { timeout: 40000, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    let out = '';
    ps.stdout.on('data', (d) => (out += d));
    await once(ps, 'close');
    report('WINDOWS PICTURE', { way, ...JSON.parse(out.trim().split('\n').at(-1)) });
  } finally {
    spawn('taskkill', ['/PID', String(brave.pid), '/T'], { stdio: 'ignore' });
    await wait(2500);
    spawn('taskkill', ['/PID', String(brave.pid), '/T', '/F'], { stdio: 'ignore' });
    await wait(1500);
  }
}
/** Where a hand would press, measured once in a window of the same size and place. */
async function measure() {
  const context = await start();
  try {
    const page = context.pages()[0];
    await desk(page, 'candidate');
    const spot = (el) => {
      const r = el.getBoundingClientRect(),
        side = (outerWidth - innerWidth) / 2;
      return [r.x + r.width / 2, r.y + r.height / 2, screenX, screenY, outerWidth, outerHeight, innerWidth, innerHeight, side];
    };
    const menu = page.locator('[data-menu="watchlist1"]:visible').first();
    const a = await menu.evaluate(spot);
    await menu.click();
    const b = await page
      .locator('.deskPop:popover-open')
      .getByRole('button', { name: /^Own window/ })
      .evaluate(spot);
    // A real press tells the page where it was on the screen, so the bars of Brave are not guessed.
    await page.keyboard.press('Escape');
    report('spots', { a, b });
    const bars = 1040 - a[7];
    const at = (s) => [Math.round(s[0] + Math.max(0, (1720 - s[6]) / 2)), Math.round(s[1] + bars - Math.max(0, (1720 - s[6]) / 2))];
    return { menu: at(a), own: at(b) };
  } finally {
    await context.close().catch(() => {});
  }
}

const WAYS = {
  'no picture': (w) => played(w, {}),
  'picture of the desk first': (w) => played(w, { main: 'mask' }),
  'picture of the desk, no mask': (w) => played(w, { main: 'plain' }),
  'picture of the new window at once': (w) => played(w, { own: 'at once' }),
  'picture of the new window after 1.5 s': (w) => played(w, { own: 'later' }),
  'both pictures': (w) => played(w, { main: 'mask', own: 'later' }),
  'old build, no picture': (w) => played(w, { arms: ['base', 'base'] }),
  'old build, picture of the desk': (w) => played(w, { arms: ['base', 'base'], main: 'mask' }),
  'old build then new, no picture': (w) => played(w, { arms: ['base', 'candidate'] }),
  'new build then old, picture of the desk': (w) => played(w, { arms: ['candidate', 'base'], main: 'mask' }),
  'Search open, no picture': (w) => played(w, { search: true }),
  'Search open, both pictures': (w) => played(w, { search: true, main: 'mask', own: 'later' }),
  'guard on every window': (w) => played(w, { guard: 'context', late: true }),
  'no guard': (w) => played(w, { guard: 'none' }),
  'no guard, picture of the desk': (w) => played(w, { guard: 'none', main: 'mask' }),
  'plain line, no picture': (w) => line(w, {}),
  'plain line, picture of the desk': (w) => line(w, { shot: true }),
  'plain line, cache off': (w) => line(w, { noCache: true }),
};

// ---------------------------------------------------------------- run
let stopped = 0;
const attempt = async (way, fn) => {
  try {
    return await fn();
  } catch (e) {
    stopped++;
    report('STOPPED', { way, error: String(e.message).split('\n')[0].slice(0, 200), line: e.stack?.match(/brave-window\.mjs:\d+/)?.[0] });
  }
};
serve('candidate');
{
  const context = await start(signedIn);
  try {
    await enroll(context.pages()[0] ?? (await context.newPage()));
  } finally {
    await context.close();
  }
}
report('signed in');
const spots = process.argv[3] === 'ends' ? null : await attempt('measure', measure);
for (const n of [1, 2]) if (spots) await attempt('trader', () => trader(`trader-${MACHINE}-signed-out-${n}`, spots));

// The earlier question, one variable at a time: `brave-window.mjs <machine> ways`.
if (process.argv[3] === 'ways') {
  const names = Object.keys(WAYS).filter((_, i) => i % 2 === MACHINE % 2);
  for (const way of names) await attempt(way, () => WAYS[way](way));
  console.log(names.map((way) => way + ': ' + results.filter((r) => r.way === way && r.dressed).length).join('\n'));
}

// ---------------------------------------------------------------- none of our app: twelve style files and one press
async function bare(guard) {
  const server = http.createServer((q, res) => {
    const css = q.url.endsWith('.css');
    res.setHeader('content-type', css ? 'text/css' : 'text/html');
    res.end(
      css
        ? 'p{color:red}'
        : '<!doctype html>' +
            Array.from({ length: 12 }, (_, i) => `<link rel=stylesheet href=/s${i}.css>`).join('') +
            '<button>open</button><script>document.querySelector("button").onclick=()=>{const w=window.own=open("","","popup,width=400,height=400"),d=w.document;d.open();d.write("<!doctype html><html><head></head><body></body></html>");d.close();for(const l of document.querySelectorAll("link"))d.head.append(d.importNode(l,true))}</script>',
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const context = await start(own());
  try {
    const page = context.pages()[0] ?? (await context.newPage()),
      loaded = [];
    if (guard) await page.route(ORDER, (r) => r.abort());
    for (let i = 0; i < 3; i++) {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      const opened = page.waitForEvent('popup');
      await page.click('button');
      const list = await opened;
      await wait(1500);
      loaded.push(await page.evaluate(() => [...window.own.document.querySelectorAll('link')].filter((l) => l.sheet).length));
      await list.close();
    }
    report('NO APP', { guard, loaded });
  } finally {
    await context.close().catch(() => {});
    server.close();
  }
}

// ---------------------------------------------------------------- Brave ends while the watchlist stands in its own window
/** Brave with a plain line to the desk only, as `line` does it. */
async function braveAt(profile, url) {
  const port = 9444;
  const brave = spawn(process.env.WINDOWS_BRAVE, [...flags(profile), '--remote-debugging-port=' + port, url], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 60 && !target; i++, await wait(500))
    target = (
      await fetch(`http://127.0.0.1:${port}/json/list`)
        .then((r) => r.json())
        .catch(() => [])
    ).find((t) => t.type === 'page' && t.url.startsWith(customerUrl));
  assert.ok(target, 'no desk');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await once(ws, 'open');
  let n = 0;
  const waiting = new Map();
  const it = { orders: 0 };
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.method === 'Network.requestWillBeSent' && ORDER.test(d.params.request.url)) it.orders++;
    waiting.get(d.id)?.(d.result ?? d);
  });
  const send = (method, params = {}) =>
    new Promise((done) => {
      waiting.set(++n, done);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const run = async (fn, userGesture = false) =>
    (await send('Runtime.evaluate', { expression: `(${fn})()`, userGesture, returnByValue: true })).result?.value;
  const gone = async () => {
    for (let i = 0; i < 100 && brave.exitCode === null && brave.signalCode === null; i++) await wait(250);
    const inTime = brave.exitCode !== null || brave.signalCode !== null;
    if (!inTime) spawn('taskkill', ['/PID', String(brave.pid), '/T', '/F'], { stdio: 'ignore' });
    ws.close();
    await wait(1500);
    return inTime;
  };
  await send('Network.enable');
  return Object.assign(it, { brave, send, run, gone });
}
const chartUp = () =>
  !document.querySelector('#desk-frame') && /\d/.test(document.querySelector('[data-box=chart1] .ohlc b')?.textContent ?? '');
const panels = () => ({
  signedIn: !!document.querySelector('.topbar [data-goes=account]'),
  watchlist: !!document.querySelector('[data-menu="watchlist1"]'),
  boxes: [...document.querySelectorAll('.boxes > .box:not([hidden])')].map((b) => b.dataset.box),
});
const until = async (b, fn) => {
  for (let j = 0; j < 80; j++, await wait(500)) if (await b.run(fn)) return;
  throw new Error('the desk did not come up');
};
const press = async (b) => {
  await b.run(() => document.querySelector('[data-menu="watchlist1"]').click(), true);
  await wait(400);
  await b.run(
    () => [...document.querySelectorAll('.deskPop:popover-open button')].find((x) => x.innerText.trim().startsWith('Own window')).click(),
    true,
  );
};
const kill = (b, ...force) => spawn('taskkill', ['/PID', String(b.brave.pid), '/T', ...force], { stdio: 'ignore' });
const ENDS = {
  'nothing out, Brave killed': { out: false, end: (b) => kill(b, '/F') },
  'watchlist out, its window closed, Brave killed 8 s later': { shut: 8, end: (b) => kill(b, '/F') },
  'watchlist out, its window closed, Brave killed 80 s later': { shut: 80, end: (b) => kill(b, '/F') },
  'watchlist out, desk loaded again': { again: true },
  'watchlist out, Brave quit': { end: (b) => void b.send('Browser.close') },
  'watchlist out, Windows closes every window': { end: (b) => kill(b) },
  'watchlist out, Brave killed': { end: (b) => kill(b, '/F') },
  'watchlist out for 45 s, Brave killed': { sits: 45, end: (b) => kill(b, '/F') },
};
async function ended(way, { out = true, sits = 8, shut, again, end }, profile = own()) {
  serve('candidate');
  let b = await braveAt(profile, DESK),
    inTime = null;
  await until(b, ready);
  await wait(1500);
  const before = await b.run(panels);
  if (out) await press(b);
  // Brave writes what a page keeps to the disk a few seconds later.
  await wait(sits * 1000);
  const during = await b.run(panels);
  assert.equal(during.watchlist, !out, 'the watchlist did not go out');
  if (shut) {
    // The way a person closes it: the window itself goes.
    const list = await fetch('http://127.0.0.1:9444/json/list').then((r) => r.json());
    const it = list.find((t) => t.type === 'page' && !t.url.startsWith(customerUrl));
    await fetch('http://127.0.0.1:9444/json/close/' + it.id);
    await wait(1500);
    report('CLOSED', { way, back: (await b.run(panels)).watchlist });
    await wait(shut * 1000);
  }
  if (again) await b.send('Page.reload');
  else {
    end(b);
    inTime = await b.gone();
    b = await braveAt(profile, customerUrl + '/trade/futures');
  }
  await wait(1500);
  await until(b, chartUp);
  await wait(5000);
  const after = await b.run(panels);
  const shot = await b.send('Page.captureScreenshot', { format: 'png' });
  if (shot.data)
    fs.writeFileSync(path.join(shots, `end ${way}${after.signedIn ? ' signed in' : ''}.png`), Buffer.from(shot.data, 'base64'));
  report(after.watchlist ? 'KEPT' : 'LOST', { way, endedByItself: inTime, before, after });
  void b.send('Browser.close');
  await b.gone();
}

// ---------------------------------------------------------------- the repair: the old build and the new one, crash by crash
const boxesNow = () => ({
  signedIn: !!document.querySelector('.topbar [data-goes=account]'),
  boxes: Object.fromEntries(
    [...document.querySelectorAll('.boxes > .box:not([hidden])')].map((b) => {
      const r = b.getBoundingClientRect();
      return [b.dataset.box, [r.x, r.y, r.width, r.height].map(Math.round)];
    }),
  ),
  size: document.querySelector('[data-box=ticket1] input')?.value ?? null,
  step: document.querySelector('[data-box=chart2] [aria-pressed=true], [data-box=chart2] [aria-checked=true]')?.textContent ?? null,
});
const menu = async (b, id, says) => {
  const did = await b.run(
    `() => { const m = document.querySelector('[data-menu="${id}"]'); if (!m) return 'no menu'; m.click(); return 'open'; }`,
    true,
  );
  assert.equal(did, 'open', id + ' has no menu');
  await wait(400);
  const hit = await b.run(
    `() => { const x = [...document.querySelectorAll('.deskPop:popover-open button')].find((x) => x.innerText.trim().startsWith('${says}')); x?.click(); return !!x; }`,
    true,
  );
  assert.ok(hit, says + ' is not in the menu of ' + id);
  await wait(500);
};
const others = async () =>
  (await fetch('http://127.0.0.1:9444/json/list').then((r) => r.json())).filter((t) => t.type === 'page' && !t.url.startsWith(customerUrl));
/** The way a person closes it: the window itself goes. */
const shutWindow = async (b) => {
  const [it] = await others();
  assert.ok(it, 'no window of its own');
  await fetch('http://127.0.0.1:9444/json/close/' + it.id);
  await wait(1500);
};
const drag = async (b, from, to) => {
  const at = (type, [x, y], buttons) =>
    b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
  await at('mouseMoved', from, 0);
  await at('mousePressed', from, 1);
  for (let i = 1; i <= 8; i++) {
    await at('mouseMoved', [from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8], 1);
    await wait(30);
  }
  await at('mouseReleased', to, 0);
  await wait(400);
};
/** Everything else on the desk changes while the watchlist is out: one panel goes for good and an edge is pulled. */
const rest = async (b) => {
  await menu(b, 'exposure1', 'Close');
  const { boxes } = await b.run(boxesNow),
    [x, y, , h] = boxes.book1;
  await drag(b, [x - 2, y + h / 2], [x - 62, y + h / 2]);
  const now = await b.run(boxesNow);
  assert.notEqual(now.boxes.book1[2], boxes.book1[2], 'the edge did not move');
};
const quit = (b) => void b.send('Browser.close');
const dead = (b) => kill(b, '/F');
const watch = ['watchlist1'];
/** `does` runs on the desk, `gone` names what somebody closed for good. */
const REPAIR = {
  'crash while it is out': { does: (b) => menu(b, 'watchlist1', 'Own window'), end: dead },
  'crash 8 s after its window closed': {
    does: async (b) => {
      await menu(b, 'watchlist1', 'Own window');
      await wait(4000);
      await shutWindow(b);
    },
    end: dead,
  },
  'desk changed while it is out, crash': {
    does: async (b) => {
      await menu(b, 'watchlist1', 'Own window');
      await rest(b);
    },
    gone: ['exposure1'],
    end: dead,
  },
  'desk changed while it is out, window closed, Brave quit': {
    does: async (b) => {
      await menu(b, 'watchlist1', 'Own window');
      await rest(b);
      await shutWindow(b);
    },
    gone: ['exposure1'],
    end: quit,
  },
  'Brave quit while it is out': { does: (b) => menu(b, 'watchlist1', 'Own window'), end: quit },
  'desk loaded again while it is out': { does: (b) => menu(b, 'watchlist1', 'Own window') },
  'closed for good while another is out, crash': {
    does: async (b) => {
      await menu(b, 'watchlist1', 'Close');
      await menu(b, 'book1', 'Own window');
    },
    back: ['book1'],
    gone: watch,
    end: dead,
  },
  'two out, crash': {
    does: async (b) => {
      await menu(b, 'watchlist1', 'Own window');
      await menu(b, 'exposure1', 'Own window');
    },
    back: ['watchlist1', 'exposure1'],
    end: dead,
  },
  'typed size, order panel at home, crash': { typed: true, back: ['ticket1'], end: dead },
  'typed size, order panel out, crash': { typed: true, does: (b) => menu(b, 'ticket1', 'Own window'), back: ['ticket1'], end: dead },
};
const verdicts = [];
async function repaired(way, arm, profile = own()) {
  const { does, back = watch, gone = [], typed, end } = REPAIR[way];
  serve(arm);
  let b = await braveAt(profile, DESK);
  await until(b, ready);
  await wait(1500);
  const before = await b.run(boxesNow);
  if (typed) {
    await b.run(() => document.querySelector('[data-box=ticket1] input').focus(), true);
    await b.send('Input.insertText', { text: '123' });
    await wait(500);
    assert.match((await b.run(boxesNow)).size, /123/, 'the size was not typed');
  }
  await does?.(b);
  // Brave writes what a page keeps to the disk a few seconds later.
  await wait(8000);
  const during = await b.run(boxesNow);
  const orders = b.orders;
  if (end) {
    end(b);
    await b.gone();
    b = await braveAt(profile, customerUrl + '/trade/futures');
  } else await b.send('Page.reload');
  await wait(1500);
  await until(b, chartUp);
  await wait(4000);
  const after = await b.run(boxesNow),
    shot = await b.send('Page.captureScreenshot', { format: 'png' });
  if (shot.data)
    fs.writeFileSync(path.join(shots, `${arm} ${way}${before.signedIn ? ' signed in' : ''}.png`), Buffer.from(shot.data, 'base64'));
  const missing = back.filter((id) => !after.boxes[id]),
    risen = gone.filter((id) => after.boxes[id]),
    // Nothing else changed, or it was home again: every panel stands to the pixel where it stood.
    moved = gone.length ? [] : Object.keys(before.boxes).filter((id) => String(before.boxes[id]) !== String(after.boxes[id]));
  const place = back.map((id) => [id, before.boxes[id], after.boxes[id] ?? null]);
  const sent = orders + b.orders;
  const good = !missing.length && !risen.length && !moved.length && !sent;
  const line = { way, arm, signedIn: before.signedIn, still: after.signedIn, good, missing, risen, moved, place, sent };
  verdicts.push(line);
  report(good ? 'GOOD' : 'BAD', {
    ...line,
    out: Object.keys(before.boxes).filter((id) => !during.boxes[id]),
    size: [during.size, after.size],
  });
  if (good && arm === 'candidate' && way === 'crash while it is out') {
    // And it goes out again as it did the first time.
    await b.run(watchWindows);
    await menu(b, 'watchlist1', 'Own window');
    await wait(2500);
    report('OUT AGAIN', await b.run(look));
  }
  quit(b);
  await b.gone();
}
const names = Object.keys(REPAIR),
  // Four machines for each on the new build, two for the four that matter on the old one.
  jobs = names.map((way, i) => [way, 'candidate', [0, 1, 2, 3].map((k) => (i + k * 2 + (i > 7 ? 1 : 0)) % 8)]);
for (const [i, way] of names.slice(0, 4).entries()) jobs.push([way, 'base', [(i + 3) % 8, (i + 7) % 8]]);
const plan = jobs.filter(([, , on]) => on.includes(MACHINE));
for (const [way, arm] of MACHINE % 2 ? plan.reverse() : plan) await attempt(way, () => repaired(way, arm));
await attempt('signed in', () =>
  repaired(MACHINE % 2 ? 'crash while it is out' : 'crash 8 s after its window closed', 'candidate', signedIn),
);
if (stopped || verdicts.some((v) => v.arm === 'candidate' && !v.good)) process.exitCode = 1;
