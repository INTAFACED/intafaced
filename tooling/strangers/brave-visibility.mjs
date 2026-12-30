import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const { customerUrl, venueUrl } = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'));
assert.equal(process.platform, 'win32');
assert.equal(new URL(customerUrl).hostname, 'localhost');
assert.equal(new URL(venueUrl).hostname, '127.0.0.1');
import { chromium } from '@playwright/test';
const report = (what, record) => console.log('[current]', what, JSON.stringify(record));
const feed = { marks: 0, closes: 0, errors: 0, sockets: 0 };
const sockets = new Map();
const profile = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'brave-tab-'));
const browser = spawn(
  process.env.WINDOWS_BRAVE,
  [
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
    '--window-size=1920,1080',
    'about:blank',
  ],
  { stdio: 'ignore' },
);
const browserId = browser.pid;
assert.ok(Number.isSafeInteger(browserId) && browserId > 0);
let blockedOrders = 0,
  exceptions = 0,
  ws;
async function until(test, timeout = 15000) {
  const end = Date.now() + timeout;
  do {
    const answer = await test();
    if (answer) return answer;
    await wait(100);
  } while (Date.now() < end);
  return null;
}
async function address() {
  const port = await until(() => {
    try {
      return Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    } catch {
      return null;
    }
  });
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
  return '127.0.0.1:' + port;
}
async function connect() {
  return chromium.connectOverCDP('http://' + (await address()), { timeout: 20000, noDefaults: true });
}
async function attach(targetId) {
  const base = await address();
  const target = await until(async () => {
    const pages = await fetch('http://' + base + '/json/list', { redirect: 'error', signal: AbortSignal.timeout(2500) })
      .then((r) => r.json())
      .catch(() => []);
    return pages.find((p) => p.type === 'page' && p.id === targetId);
  });
  assert.ok(target && new URL(target.webSocketDebuggerUrl).host === base);
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await once(ws, 'open', { signal: AbortSignal.timeout(8000) });
  const pending = new Map();
  let seq = 0;
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('CDP timeout'));
      }, 12000);
      pending.set(id, (m) => {
        clearTimeout(timer);
        if (m.error) reject(new Error('CDP operation'));
        else resolve(m.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    }
    if (m.method === 'Runtime.exceptionThrown') exceptions++;
    if (m.method === 'Network.webSocketCreated') {
      const u = new URL(m.params.url);
      if (u.host === new URL(customerUrl).host && u.pathname === '/ws/stream') sockets.set(m.params.requestId, ++feed.sockets);
    }
    const socket = sockets.get(m.params?.requestId);
    if (socket && m.method === 'Network.webSocketClosed') feed.closes++;
    if (socket && m.method === 'Network.webSocketFrameError') feed.errors++;
    if (socket && m.method === 'Network.webSocketFrameReceived') {
      try {
        const { ch, data } = JSON.parse(m.params.response.payloadData);
        if (ch === 'marks' && data?.marks?.['BTC-PERP']) {
          feed.lastBTC = String(data.marks['BTC-PERP']).replace(/\.0+$/, '');
          feed.lastSocket = socket;
          feed.lastAt = Date.now();
          feed.marks++;
        }
      } catch {
        /* No raw traffic. */
      }
    }
    if (m.method === 'Fetch.requestPaused') {
      const { request, requestId } = m.params;
      const url = new URL(request.url);
      const order = ['/venue/session/start', '/venue/prepare', '/venue/submit'].some((p) => url.pathname.endsWith(p));
      if (order) blockedOrders++;
      const allowed = ['localhost', '127.0.0.1'].includes(url.hostname) && !order;
      const action = allowed
        ? send('Fetch.continueRequest', { requestId })
        : send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      action.catch(() => {});
    }
  };
  await send('Network.enable');
  await send('Runtime.enable');
  return send;
}
async function nativeSwitch(next) {
  const ps = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -Name Foreground -Namespace Test -MemberDefinition '
      [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
      [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint owner);
      [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr window);'
    $browser=Get-Process -Id ${browserId}
    if($browser.ProcessName -ne 'brave') {exit 4}
    function Test-BraveForeground {
      [uint32]$owner=0
      [void][Test.Foreground]::GetWindowThreadProcessId([Test.Foreground]::GetForegroundWindow(),[ref]$owner)
      return $owner -eq $browser.Id
    }
    if (!(Test-BraveForeground)) {
      if($browser.MainWindowHandle -eq [IntPtr]::Zero) {exit 5}
      [void][Test.Foreground]::SetForegroundWindow($browser.MainWindowHandle)
      Start-Sleep -Milliseconds 350
    }
    if (!(Test-BraveForeground)) {exit 3}
    if (${next === null ? '$true' : '$false'}) {exit 0}
    [System.Windows.Forms.SendKeys]::SendWait('${next ? '^t' : '^+{TAB}'}')
  `,
    ],
    { timeout: 20000, windowsHide: true, stdio: 'ignore' },
  );
  const [status] = await once(ps, 'exit');
  report('foreground check', { status });
  assert.equal(status, 0);
}
// Collect only lifecycle events and the public BTC watchlist reading. Require a hit-testable price on two frames.
function observe() {
  const events = [];
  for (const type of ['visibilitychange', 'freeze', 'resume', 'focus', 'blur', 'pagehide', 'pageshow']) {
    const target = ['visibilitychange', 'freeze', 'resume'].includes(type) ? document : window;
    target.addEventListener(type, (e) => events.push([e.type, e.isTrusted, document.visibilityState, Date.now()]));
  }
  const find = () => {
    const spans = document.querySelectorAll('.watchrow[data-goes="coin BTC-PERP"] > span');
    for (const el of spans) {
      const text = el.innerText.replace(/[$,\s]/g, '').replace(/\.0+$/, '');
      if (!/^\d{4,7}(?:\.\d+)?$/.test(text)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const hit = el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      return { price: text, hit };
    }
    return { price: null, hit: false };
  };
  // Collect the market indicators only. Text in a display:none
  // branch can disagree with the on-screen status, so record its visibility.
  const trace = [];
  const classes = (el) => el?.getAttribute('class')?.trim() ?? '';
  const text = (el) => (el?.innerText ?? el?.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const shown = (el) => {
    if (!el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2;
    if (x < 0 || x >= innerWidth || y < 0 || y >= innerHeight) return false;
    return el.contains(document.elementFromPoint(x, y));
  };
  const label = (el) => (el ? { text: text(el), shown: shown(el), display: getComputedStyle(el).display } : null);
  const visual = (el) => {
    if (!el) return null;
    const css = getComputedStyle(el);
    return { cls: classes(el), color: css.color, opacity: css.opacity, filter: css.filter, shown: shown(el) };
  };
  const desk = () => {
    const ticket = document.querySelector('[data-box=ticket1] .ticket[data-market="BTC-PERP"]');
    const number = (el) => Number(el?.textContent.replace(/[^0-9.]/g, '')) || null;
    const field = (name) => Number(ticket?.querySelector('[data-label="' + name + '"] input')?.value?.replace(/[^0-9.]/g, ''));
    const charts = [1, 2, 3].map((n) => document.querySelector('[data-box=chart' + n + '] .chart[data-market="BTC-PERP"]'));
    return {
      account: !!document.querySelector('.topbar [data-goes=account]'),
      panels: document.querySelectorAll('[data-box]').length,
      plots: document.querySelectorAll('.plot').length,
      pro: document.querySelector('.topbar .active')?.ariaLabel === 'Pro desk',
      limit: field('Limit price') === 57123,
      size: field('Size') === 0.002,
      lastTrade: number(document.querySelector('.strip strong')),
      canvases: charts.every((el) => !!el?.querySelector('canvas')?.width),
      closes: charts.map((el) =>
        number([...(el?.querySelectorAll('.ohlc i') ?? [])].find((i) => i.textContent.trim() === 'C')?.nextElementSibling),
      ),
    };
  };
  const snapshot = () => {
    const rows = [...document.querySelectorAll('.watchrow[data-goes="coin BTC-PERP"]')];
    const row = rows.find(shown) ?? rows.find((el) => [...el.querySelectorAll(':scope > span')].some(shown)) ?? rows[0];
    const root = row?.closest('.summit') ?? document.querySelector('.summit');
    const foot = root?.querySelector('.foot');
    const status = foot?.querySelector('[role="status"]');
    const long = status?.querySelector('.sayAll');
    const short = status?.querySelector('.sayShort');
    const strip = root?.querySelector('.strip');
    const mark =
      strip?.querySelector('.stat1 b') ??
      [...(strip?.querySelectorAll('.stat') ?? [])]
        .find((s) => text(s.querySelector('small')).toLowerCase() === 'mark')
        ?.querySelector('b');
    const spans = [...(row?.querySelectorAll(':scope > span:not(.trend)') ?? [])];
    const [price, change] = spans;
    const styled = (el) => {
      if (!el) return null;
      const related = el.closest('.old,.quiet,.before,.past,.stale,.muted,.waking,[data-old],[data-quiet],[data-stale]');
      return { ...visual(el), oldOrQuietAncestor: related ? classes(related) || related.tagName : null };
    };
    return {
      desk: desk(),
      summit: root ? { asOf: root.hasAttribute('data-as-of'), asleep: root.hasAttribute('data-asleep') } : null,
      footer: {
        cls: classes(foot),
        status: label(status),
        all: label(long),
        short: label(short),
        dot: visual(status?.querySelector('.dot')),
      },
      strip: {
        market: text(strip?.querySelector('button b')),
        asOf: label(strip?.querySelector('.asOf')),
        asOfStyle: visual(strip?.querySelector('.asOf')),
        mark: label(mark),
        markStyle: styled(mark),
      },
      watch: {
        row: styled(row),
        price: text(price),
        style: styled(price),
        change: styled(change),
        trend: classes(row?.querySelector('.trend')),
      },
    };
  };
  let tracing = false,
    target,
    frame = 0,
    sequence = 0,
    currentFrames = 0;
  const channel = new MessageChannel();
  const capture = (kind, n, stamp) => {
    const at = Date.now();
    const view = snapshot();
    const s = { kind, n, at, stamp, focus: document.hasFocus(), visibility: document.visibilityState, view };
    trace.push(s);
    return s;
  };
  channel.port1.onmessage = ({ data: n }) => {
    if (document.visibilityState === 'visible') capture('task', n);
  };
  const recordFrame = (stamp) => {
    if (!tracing || document.visibilityState !== 'visible') return;
    const s = capture('raf', ++frame, Math.round(stamp * 10) / 10);
    channel.port2.postMessage(frame);
    const cell = s.view.watch;
    const matches = cell.style?.shown && cell.price.replace(/[$,\s]/g, '').replace(/\.0+$/, '') === target;
    currentFrames = matches ? currentFrames + 1 : 0;
    if (currentFrames >= 3 || frame >= 1000) tracing = false;
    else requestAnimationFrame(recordFrame);
  };
  document.addEventListener('visibilitychange', (e) => {
    if (
      !e.isTrusted ||
      document.visibilityState !== 'visible' ||
      !expected ||
      sequence ||
      !events.some(([t, trusted, v]) => trusted && t === 'visibilitychange' && v === 'hidden')
    )
      return;
    sequence++;
    target = expected;
    tracing = true;
    capture('visible-event', 0);
    setTimeout(() => capture('after-event-task', 0), 0);
    requestAnimationFrame(recordFrame);
  });
  let expected,
    previous = false,
    firstVisibleFrame,
    firstMatch,
    confirmed;
  document.addEventListener('visibilitychange', (e) => {
    if (e.isTrusted && document.visibilityState === 'visible' && expected && !confirmed) {
      requestAnimationFrame(() => {
        firstVisibleFrame = { at: Date.now(), focus: document.hasFocus(), ...find() };
      });
    }
  });
  function tick() {
    if (!expected || confirmed) return;
    const { price, hit } = find();
    const ok = price === expected && hit && document.visibilityState === 'visible' && document.hasFocus();
    if (ok) firstMatch ??= Date.now();
    if (previous && ok) {
      confirmed = Date.now();
      return;
    }
    previous = ok;
    requestAnimationFrame(tick);
  }
  window.deskObservation = {
    status: snapshot,
    desk,
    collected: () => ({ trace, tracing, currentFrames, frame }),
    ready: () => sequence > 0 && !tracing && trace.at(-1)?.kind === 'task' && trace.at(-1).n === frame,
    expect(price) {
      trace.length = 0;
      frame = sequence = currentFrames = 0;
      expected = price;
      previous = false;
      firstVisibleFrame = null;
      firstMatch = null;
      confirmed = null;
      requestAnimationFrame(tick);
    },
    read() {
      return {
        events,
        visibility: document.visibilityState,
        focus: document.hasFocus(),
        origin: performance.timeOrigin,
        brave: !!navigator.brave,
        headless: navigator.userAgent.includes('HeadlessChrome'),
        width: innerWidth,
        height: innerHeight,
        dpr: devicePixelRatio,
        plots: document.querySelectorAll('.plot .ohlc b').length,
        dialog: !!document.querySelector('dialog[open]'),
        confirmed,
        firstVisibleFrame,
        firstMatch,
        ...find(),
      };
    },
  };
}

const health = () => ({ blockedOrders, exceptions });
const stop = () => {
  ws?.close();
  browser.kill();
};
export { connect, attach, observe, until, feed, health, stop, nativeSwitch };
