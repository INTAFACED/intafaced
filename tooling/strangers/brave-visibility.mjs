// Short, signed-out Windows test on the local practice stack. No Playwright page, focus emulation or synthetic lifecycle events.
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
const pro = customerUrl + '/trade/futures?from=film&layout=pro&place=positions';
const report = (what, record) => console.log('[visibility]', what, JSON.stringify(record));
// Run each timing in its own clean profile on the same local TEST services.
if (process.argv[2] === 'freeze-pair') {
  let failed = false;
  for (const delay of [0, 650]) {
    report('case start', { delay });
    const worker = spawn(process.execPath, [process.argv[1], 'freeze', String(delay)], { stdio: 'inherit' });
    const [status] = await once(worker, 'exit');
    report('case end', { delay, status });
    if (status !== 0) failed = true;
  }
  process.exit(failed ? 1 : 0);
}
let delayMs = Number(process.argv[3] ?? 0);
assert.ok([0, 650].includes(delayMs));
let catchingUp = false;
const timings = [];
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
const failures = [];
let stage = 'launch',
  blockedOrders = 0,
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
async function attach() {
  const port = await until(() => {
    try {
      return Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    } catch {
      return null;
    }
  });
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
  const base = '127.0.0.1:' + port;
  const target = await until(async () => {
    const pages = await fetch('http://' + base + '/json/list', { redirect: 'error', signal: AbortSignal.timeout(2500) })
      .then((r) => r.json())
      .catch(() => []);
    return pages.find((p) => p.type === 'page' && p.url === 'about:blank');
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
    if (m.method === 'Fetch.requestPaused') {
      const { request, requestId } = m.params;
      const url = new URL(request.url);
      const order = ['/venue/session/start', '/venue/prepare', '/venue/submit'].some((p) => url.pathname.endsWith(p));
      if (order) blockedOrders++;
      const allowed = ['localhost', '127.0.0.1'].includes(url.hostname) && !order;
      // The delayed case holds local ticker responses only. Leave the stream and response bytes untouched.
      const ticker = allowed && url.origin === new URL(customerUrl).origin && url.pathname.endsWith('/venue/tickers');
      const response = m.params.responseStatusCode !== undefined || m.params.responseErrorReason !== undefined;
      if (ticker && response) {
        const item = { status: m.params.responseStatusCode ?? 0, at: Date.now() };
        timings.push(item);
        const hold = delayMs && item.status === 200 ? delayMs : 0;
        const release = async () => {
          if (hold) await wait(hold);
          item.released = Date.now();
          await send('Fetch.continueResponse', { requestId });
          item.ok = true;
        };
        release().catch(() => {
          item.ok = false;
        });
        return;
      }
      if (ticker && catchingUp) {
        report('return ticker request', { at: Date.now(), delayMs });
        if (delayMs) {
          send('Fetch.continueRequest', { requestId, interceptResponse: true }).catch(() => failures.push('ticker interception'));
          return;
        }
      }
      const action = allowed
        ? send('Fetch.continueRequest', { requestId })
        : send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      action.catch(() => {});
    }
  };
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http://*' }, { urlPattern: 'https://*' }] });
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
async function mark(price) {
  const response = await fetch(venueUrl + '/test/set-mark', {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ symbol: 'BTC-PERP', price }),
    signal: AbortSignal.timeout(5000),
  });
  assert.ok(response.ok && (await response.json()).ok);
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
  // Isolate the labels on the public, signed-out desk. Text in a display:none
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
try {
  const send = await attach();
  const read = async (expression) => {
    const reply = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (reply.exceptionDetails) throw new Error('Observation unavailable');
    return reply.result.value;
  };
  const state = () => read('window.deskObservation?.read()');
  const expect = async (price) => {
    assert.match(price, /^\d{5}$/);
    await read('window.deskObservation.expect("' + price + '")');
  };
  const seen = async (price) =>
    until(async () => {
      const s = await state();
      return s?.confirmed && s.hit && s.price === price && s.visibility === 'visible' && s.focus ? s : null;
    });
  stage = 'open Pro';
  await send('Emulation.setDeviceMetricsOverride', {
    width: 5120,
    height: 1440,
    deviceScaleFactor: 1,
    mobile: false,
    screenWidth: 5120,
    screenHeight: 1545,
  });
  await send('Page.navigate', { url: pro });
  assert.ok(await until(() => read('location.pathname==="/trade/futures" && document.readyState!=="loading"').catch(() => false), 30000));
  await read('(' + observe.toString() + ')()');
  await send('Page.bringToFront');
  await nativeSwitch(null);
  const ready = await until(async () => {
    const s = await state();
    return s?.price && s.hit && s.plots && s.focus ? s : null;
  }, 30000);
  report('loaded', ready ?? (await state()));
  assert.ok(ready?.brave && !ready.headless && ready.width === 5120 && ready.height === 1440 && ready.dpr === 1);
  stage = 'baseline';
  await expect('60100');
  await mark('60100');
  const baseline = await seen('60100');
  report('baseline', baseline ?? (await state()));
  assert.ok(baseline);
  report('baseline labels', await read('window.deskObservation.status()'));
  for (const [mode, first, last, next, delay] of [
    ['ordinary', '60200', '60300', '60400', 0],
    ['freeze', '60500', '59800', '59900', 0],
    ['freeze', '60100', '60200', '60300', 650],
  ]) {
    if (process.argv[2] !== 'series' && (mode !== process.argv[2] || delay !== delayMs)) continue;
    delayMs = delay;
    timings.length = 0;
    report('case', { mode, delay });
    stage = mode + ' switch';
    const start = await state();
    await expect(last);
    await nativeSwitch(true);
    const hidden = await until(async () => {
      const s = await state();
      return s?.visibility === 'hidden' && !s.focus ? s : null;
    }, 8000);
    report(mode + ' away', hidden ?? (await state()));
    assert.ok(hidden);
    const hid = hidden.events
      .slice(start.events.length)
      .find(([event, trusted, v]) => event === 'visibilitychange' && trusted && v === 'hidden');
    assert.ok(hid);
    const marks = [];
    let requested = false;
    try {
      if (mode === 'freeze') {
        stage = 'freeze request';
        await send('Page.setWebLifecycleState', { state: 'frozen' });
        requested = true;
        await wait(500);
      }
      stage = mode + ' price changes';
      const firstAt = Date.now();
      await mark(first);
      marks.push({ price: first, start: firstAt, at: Date.now() });
      report(mode + ' mark', marks.at(-1));
      await wait(33000);
      const lastAt = Date.now();
      await mark(last);
      marks.push({ price: last, start: lastAt, at: Date.now() });
      report(mode + ' mark', marks.at(-1));
      await wait(32000);
    } finally {
      catchingUp = true;
      if (requested) await send('Page.setWebLifecycleState', { state: 'active' });
    }
    stage = mode + ' return';
    const before = await state();
    report(mode + ' before return', before);
    report('hidden labels', await read('window.deskObservation.status()'));
    // This connection stays attached to the desk target from startup. Never rely on tab order.
    report(mode + ' activate', { method: 'Page.bringToFront', sameDocument: before.origin === ready.origin, at: Date.now() });
    await send('Page.bringToFront');
    const end = (await seen(last)) ?? (await state());
    const changes = end.events.slice(start.events.length);
    const events = changes.filter((e) => e[1]);
    const visible = events.find(([event, , v]) => event === 'visibilitychange' && v === 'visible');
    const freeze = events.find(([event]) => event === 'freeze'),
      resume = events.find(([event]) => event === 'resume');
    const hiddenMs = visible ? visible[3] - hid[3] : null;
    const frameMs = visible && end.confirmed ? end.confirmed - visible[3] : null;
    const frozenMs = freeze && resume ? resume[3] - freeze[3] : null;
    const ok =
      before.visibility === 'hidden' &&
      end.visibility === 'visible' &&
      end.focus &&
      end.origin === ready.origin &&
      end.hit &&
      end.price === last &&
      last !== start.price &&
      hiddenMs >= 65000 &&
      frameMs !== null &&
      frameMs >= 0 &&
      events.filter((e) => e[0] === 'visibilitychange').length === 2 &&
      (mode !== 'freeze' ||
        (frozenMs >= 64000 &&
          freeze?.[2] === 'hidden' &&
          resume?.[2] === 'hidden' &&
          hid[3] <= freeze[3] &&
          marks.length === 2 &&
          freeze[3] <= marks[0].start &&
          marks[1].at <= resume[3] &&
          resume[3] <= visible?.[3]));
    report(mode + ' returned', { ok, hiddenMs, frameMs, frozenMs, ...end });
    if (!ok) failures.push(mode + ' lifecycle or quote');
    stage = 'return labels';
    const complete = await until(() => read('window.deskObservation.ready()'), 1500);
    const { trace, tracing, currentFrames, frame } = await read('window.deskObservation.collected()');
    const states = new Map();
    for (const { view, at, ...sample } of trace) {
      const key = JSON.stringify(view);
      if (!states.has(key)) {
        states.set(key, states.size + 1);
        report('label state', { id: states.size, ...view });
      }
      report('sample', { ...sample, at, delta: visible ? at - visible[3] : null, id: states.get(key) });
    }
    const visibleSamples = trace.filter((x) => x.kind === 'raf');
    const clean = (s) => s?.replace(/[$,\s]/g, '').replace(/\.0+$/, '');
    const stale = visibleSamples.filter(({ view }) => clean(view.watch.price) !== last || clean(view.strip.mark?.text) !== last);
    const unsafe = stale.filter(
      ({ view }) => !view.strip.asOf?.shown && !/reconnect|waiting|offline|delayed|connecting/i.test(view.footer.status?.text ?? ''),
    );
    const fresh = visibleSamples.filter(({ view }) => clean(view.watch.price) === last && clean(view.strip.mark?.text) === last);
    report('sampling complete', {
      complete,
      tracing,
      currentFrames,
      frame,
      states: states.size,
      stale: stale.length,
      unsafe: unsafe.length,
      fresh: fresh.length,
    });
    if (unsafe.length || !fresh.length) failures.push(mode + ' freshness or status');
    if (!complete || currentFrames < 2 || !trace.some((x) => x.kind === 'raf' && x.view.footer.status && x.view.watch.style?.shown))
      failures.push('incomplete frame evidence');
    catchingUp = false;
    if (delayMs) {
      const held = await until(() => timings.some((t) => t.status === 200 && t.ok === true), 2500);
      if (!held) failures.push('missing delayed TEST response');
    }
    report('ticker timing', { delayMs, timings });
    stage = mode + ' next quote';
    await expect(next);
    const nextAt = Date.now();
    await mark(next);
    const updated = await seen(next);
    report('next labels', await read('window.deskObservation.status()'));
    report(mode + ' next', { requestedAt: nextAt, ...(updated ?? (await state())) });
    if (!updated || updated.origin !== ready.origin || updated.confirmed < nextAt || updated.confirmed <= end.confirmed)
      failures.push(mode + ' next quote');
  }
  if (blockedOrders || exceptions) failures.push('unexpected request or page error');
  stage = 'complete';
} catch (e) {
  failures.push(stage);
  report('error', { stage, name: e.name, where: e.stack?.match(/brave-visibility.mjs:\d+:\d+/)?.[0] });
} finally {
  report('finished', { stage, blockedOrders, exceptions, failures });
  ws?.close();
  browser.kill();
  if (failures.length) process.exitCode = 1;
}
