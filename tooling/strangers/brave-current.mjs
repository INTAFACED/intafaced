// Separate from the recorded walks. Each test uses a fresh local Windows profile with Brave's own browser defaults.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { preCreateLocalAccount } from './windows-replay.mjs';
import { parseMoneyUnits } from './money-units.mjs';
import { stateOfReview } from './brave-review.mjs';

const { customerUrl, venueUrl, outboxPath } = JSON.parse(
  fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'),
);
assert.equal(process.platform, 'win32');
assert.ok(process.env.WINDOWS_BRAVE);
for (const url of [customerUrl, venueUrl]) assert.ok(['localhost', '127.0.0.1'].includes(new URL(url).hostname));
const pro = customerUrl + '/trade/futures?from=film&layout=pro&place=positions';
const report = (...args) => console.log('[current]', ...args);
const failures = [];
const trace = (e) => [
  e.name,
  e.stack
    ?.split('\n')
    .find((x) => /brave-(current|marks)\.mjs:/.test(x))
    ?.match(/mjs:\d+:\d+/)?.[0],
];
async function launch(profile) {
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'desk-profile-'));
  const opts = {
    executablePath: process.env.WINDOWS_BRAVE,
    viewport: { width: profile.width, height: profile.height },
    screen: { width: profile.width, height: profile.height + 105 },
    deviceScaleFactor: profile.deviceScaleFactor,
    timeout: 20000,
  };
  try {
    return await chromium.launchPersistentContext(dir, {
      ...opts,
      headless: false,
      ignoreDefaultArgs: true,
      args: ['--remote-debugging-pipe', '--user-data-dir=' + dir, '--no-first-run', '--no-default-browser-check', 'about:blank'],
    });
  } catch (e) {
    report('headed launch failed, collecting headless evidence', ...trace(e));
    failures.push('headed launch');
    return chromium.launchPersistentContext('', { ...opts, headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  }
}

async function timing(page) {
  await page.addInitScript(() => {
    const events = [];
    window.deskTrace = events;
    let appeared;
    const first = new MutationObserver(() => {
      if (!document.querySelector('#root .topbar button[aria-label=Scan]')) return;
      appeared = performance.now();
      first.disconnect();
    });
    first.observe(document, { subtree: true, childList: true });
    window.addEventListener(
      'click',
      (e) => {
        if (e.target.closest?.('.topbar button')?.ariaLabel !== 'Scan') return;
        const delay = Math.round(e.timeStamp - appeared);
        setTimeout(() => {
          window.scanClick = { delay, prevented: e.defaultPrevented, trusted: e.isTrusted, at: Math.round(e.timeStamp) };
        }, 0);
      },
      true,
    );
    for (const event of ['pointerdown', 'pointerup', 'click'])
      document.addEventListener(
        event,
        (e) => {
          const label = e.target.closest?.('.topbar button')?.ariaLabel;
          events.push([
            event,
            ['Scan', 'Portfolio', 'Execution', 'Pro desk'].includes(label) ? label : 'elsewhere',
            e.isTrusted,
            Math.round(performance.now()),
          ]);
          if (events.length > 20) events.shift();
        },
        true,
      );
    let last;
    new MutationObserver(() => {
      const label = document.querySelector('.topbar .active')?.ariaLabel;
      if (label !== last) {
        last = label;
        events.push([
          'active',
          ['Scan', 'Portfolio', 'Execution', 'Pro desk'].includes(label) ? label : 'elsewhere',
          Math.round(performance.now()),
        ]);
        if (events.length > 20) events.shift();
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
  });
}

async function chart(page) {
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('.plot')).some(
      (plot) =>
        plot.getBoundingClientRect().height > 0 &&
        plot.querySelector('canvas')?.width > 0 &&
        /\d/.test(plot.querySelector('.ohlc b')?.textContent ?? ''),
    ),
  );
}
async function load(page) {
  const start = Date.now();
  await page.goto(pro, { waitUntil: 'domcontentloaded' });
  const [plot, ready] = await Promise.all([
    chart(page).then(() => Date.now() - start),
    page
      .waitForFunction(() => {
        const scan = document.querySelector('#root .topbar button[aria-label="Scan"]');
        if (!scan || document.querySelector('#desk-frame') || scan.disabled) return false;
        const r = scan.getBoundingClientRect();
        return scan.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })
      .then(() => Date.now() - start),
  ]);
  const metrics = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    dpr: devicePixelRatio,
    panels: document.querySelectorAll('[data-box]').length,
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    visible: document.visibilityState,
    focused: document.hasFocus(),
    brave: !!navigator.brave,
    headless: navigator.userAgent.includes('HeadlessChrome'),
  }));
  report('load', JSON.stringify({ ...metrics, chartMs: plot, scanReadyMs: ready }));
  assert.equal(metrics.overflow, 0);
  assert.equal(metrics.visible, 'visible');
}
async function cycle(page) {
  const ms = [];
  for (const label of ['Scan', 'Portfolio', 'Execution', 'Pro desk']) {
    const button = page.locator('#root .topbar').getByRole('button', { name: label, exact: true }).first();
    const start = Date.now();
    try {
      await button.click({ timeout: 8000 });
      await page.waitForFunction((name) => document.querySelector('.topbar .active')?.ariaLabel === name, label, { timeout: 5000 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
    } catch (e) {
      report('switch failed', label, JSON.stringify(await page.evaluate(() => [window.scanClick, window.deskTrace])));
      throw e;
    }
    ms.push(Date.now() - start);
  }
  report('Scan Portfolio Execution Pro ms', ms.join(' '), JSON.stringify(await page.evaluate(() => window.scanClick)));
}
async function nativeShortcut(page) {
  await page.bringToFront();
  await page.evaluate(() => {
    window.ctrlSeen = false;
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.isTrusted && e.ctrlKey && e.key.toLowerCase() === 'k') window.ctrlSeen = true;
      },
      true,
    );
  });
  // Send through Windows only when Brave owns the foreground window on this isolated runner.
  const cdp = await page.context().browser().newBrowserCDPSession();
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  await cdp.detach();
  const browserId = processInfo.find((p) => p.type === 'browser')?.id;
  assert.ok(Number.isSafeInteger(browserId) && browserId > 0);
  const attempt = spawnSync(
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
    [System.Windows.Forms.SendKeys]::SendWait('^k')
  `,
    ],
    { timeout: 20000, windowsHide: true, stdio: 'ignore' },
  );
  await wait(1000);
  const result = await page.evaluate(() => ({
    received: window.ctrlSeen,
    focused: document.hasFocus(),
    search: !!document.querySelector('dialog[open] .cmdPanel input[role=combobox]:focus'),
  }));
  report('Windows Ctrl+K', attempt.status, JSON.stringify(result));
  if (result.search) {
    await page.keyboard.press('Escape');
    await page.locator('dialog[open] .cmdPanel').waitFor({ state: 'hidden' });
  } else if (result.received || (!result.focused && attempt.status === 0)) failures.push('native shortcut did not open search');
  return attempt.status === 0 && result.received && result.focused && result.search;
}

// Windows can deny foreground activation to subsequent processes. Keep one foreground window
// for these OS shortcuts, then use independent browser profiles for each first trade as before.
async function foregroundMatrix(page) {
  await timing(page);
  const cdp = await page.context().newCDPSession(page);
  for (const [width, height, deviceScaleFactor] of screens) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      screenWidth: width,
      screenHeight: height + 105,
      mobile: false,
    });
    await load(page);
    const dims = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
    assert.deepEqual(dims, [width, height, deviceScaleFactor]);
    await page.locator('.topbar button[aria-label="Pro desk"]').first().click();
    const opened = await nativeShortcut(page);
    if (!opened) failures.push('Windows did not verify Ctrl+K ' + width);
    await page.reload({ waitUntil: 'domcontentloaded' });
    const scan = page.locator('#root .topbar button[aria-label=Scan]').first();
    await scan.click({ timeout: 8000 });
    await page.waitForFunction(() => document.querySelector('.topbar .active')?.ariaLabel === 'Scan', null, { timeout: 5000 });
    const times = await page.evaluate(() => ({ clicked: window.scanClick?.at, active: Math.round(performance.now()) }));
    report('signed in, direct reload to first Scan ms', width, JSON.stringify(times), 'native shortcut', opened);
    assert.equal(await scan.getAttribute('aria-pressed'), 'true');
    await page.locator('#root .topbar button[aria-label="Pro desk"]').first().click();
    await page.waitForFunction(() => document.querySelector('.topbar .active')?.ariaLabel === 'Pro desk');
    await chart(page);
  }
}
async function checkKeys(page) {
  const at = Date.now();
  await page.keyboard.press('Control+k');
  // A signed-in person's empty search shows a question. The words are different for a visitor.
  const input = page.locator('dialog[open] .cmdPanel input[role=combobox]:focus');
  await input.waitFor({ timeout: 6000 });
  report('Ctrl+K ms', Date.now() - at, 'search hint', await input.evaluate((el) => el.placeholder.includes('Search')));
  await page.keyboard.type('ETH');
  await page.waitForFunction(() => document.querySelector('dialog[open] .cmdPanel input[role=combobox]:focus')?.value === 'ETH', null, {
    timeout: 5000,
  });
  await page.keyboard.press('Escape');
  if (await page.locator('dialog[open] .cmdPanel').isVisible()) await page.keyboard.press('Escape');
  await page.locator('dialog[open] .cmdPanel').waitFor({ state: 'hidden', timeout: 5000 });
}

async function session(page, minutes) {
  let errors = 0,
    frames = 0;
  page.on('pageerror', () => errors++);
  const feed = { sockets: 0, closed: 0, errors: 0, book: 0, marks: 0, trades: 0, candles: 0 };
  page.on('websocket', (ws) => {
    const stream = new URL(ws.url());
    if (stream.pathname !== '/ws/stream' || stream.host !== new URL(customerUrl).host) return;
    feed.sockets++;
    ws.on('close', () => feed.closed++);
    ws.on('socketerror', () => feed.errors++);
    ws.on('framereceived', ({ payload }) => {
      frames++;
      try {
        const { ch, data } = JSON.parse(String(payload));
        if (['book', 'marks', 'trades', 'candles'].includes(ch) && data?.type && data.type !== 'status') feed[ch]++;
      } catch {
        /* Count transport frames separately from usable market data. */
      }
    });
  });
  await timing(page);
  await load(page);
  const from = Date.now();
  const end = from + minutes * 60000;
  let turns = 0,
    priorFrames = 0,
    priorUpdates = 0;
  for (;;) {
    try {
      await cycle(page);
      await checkKeys(page);
      await chart(page);
    } catch (e) {
      report('session failure', turns + 1, ...trace(e), JSON.stringify(await stateOfReview(page)));
      failures.push('session controls ' + (turns + 1));
      await page.keyboard.press('Escape');
    }
    const sample = await page.evaluate(() => ({
      doc: document.visibilityState,
      heapMiB: Math.round(performance.memory.usedJSHeapSize / 1048576),
      panels: document.querySelectorAll('[data-box]').length,
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      account: !!document.querySelector('.topbar [data-goes=account]'),
      stuck: !!document.querySelector('.topbar')?.closest('[inert]'),
    }));
    const updates = feed.book + feed.marks + feed.trades + feed.candles;
    report('stream', JSON.stringify(feed));
    report('session', ++turns, Math.floor((Date.now() - from) / 1000), 's', JSON.stringify({ ...sample, errors, frames }));
    if (sample.doc !== 'visible' || !sample.account || sample.stuck || sample.overflow || errors) failures.push('session view ' + turns);
    if (turns > 1 && frames === priorFrames) failures.push('session socket ' + turns);
    if (turns > 1 && updates === priorUpdates) failures.push('no market updates ' + turns);
    priorUpdates = updates;
    priorFrames = frames;
    if (Date.now() >= end) break;
    await wait(Math.max(0, Math.min(5 * 60000, end - Date.now())));
  }
  report('session complete', Math.floor((Date.now() - from) / 1000), 's', turns, 'cycles');
}

// Several down events before a single release exercise the browser's native key-repeat flag.
async function heldEnter(page, until) {
  await page.keyboard.down('Enter');
  try {
    if (until) await until.waitFor({ timeout: 12000 });
    await wait(550);
    for (let i = 0; i < 6; i++) {
      await page.keyboard.down('Enter');
      await wait(100);
    }
  } finally {
    await page.keyboard.up('Enter');
  }
}

async function firstTrade(page, ask, home, held, marks = false) {
  let stage = 'start',
    submits = 0,
    errors = 0;
  page.on('pageerror', () => errors++);
  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/v1/venue/submit') submits++;
  });
  const flat = async () => {
    assert.equal((await ask('/positions')).length, 0);
    assert.equal((await ask('/open-orders')).length, 0);
  };
  try {
    if (home) {
      await page.goto(customerUrl + '/');
      await page.locator('.me > button .me-name').first().waitFor();
      const tour = page.getByRole('dialog', { name: 'A short look around' });
      if (await tour.isVisible()) await tour.locator('section:not([inert])').getByRole('button', { name: 'Skip', exact: true }).click();
    } else await load(page);
    await flat();
    assert.equal((await ask('/order-history')).length, 0);
    stage = 'open search';
    await page.keyboard.press('Control+k');
    await page.waitForFunction(() => document.activeElement instanceof HTMLInputElement && !document.activeElement.value);
    await page.keyboard.type('long BTC risk $25 stop 2%', { delay: 45 });
    stage = 'review';
    await wait(1100);
    const scope = page.locator(home ? '.form.review:visible' : 'dialog.review[open]');
    const allow = scope.getByRole('button', { name: /^(Allow trading|Allow stops|Agree to the fee)/, disabled: false });
    const confirm = scope.getByRole('button', { name: home ? /^Hold to long BTC/i : /^Confirm buy BTC/i, disabled: false });
    if (held) {
      await page.evaluate(() => {
        const totals = (window.enterCounts = { repeats: 0, allow: 0, confirm: 0 });
        window.addEventListener(
          'keydown',
          (e) => {
            if (e.isTrusted && e.key === 'Enter' && e.repeat) totals.repeats++;
          },
          true,
        );
        window.addEventListener(
          'click',
          (e) => {
            const b = e.target.closest?.('dialog.review[open] button');
            if (!b || !e.isTrusted) return;
            if (b.innerText.startsWith('Allow trading')) totals.allow++;
            if (b.innerText.startsWith('Confirm')) totals.confirm++;
          },
          true,
        );
      });
      await heldEnter(page, allow);
      assert.equal(submits, 0);
      assert.ok(await allow.evaluate((b) => b === document.activeElement));
      report('held review, permission focused, no grant', JSON.stringify(await page.evaluate(() => window.enterCounts)));
    } else await page.keyboard.press('Enter');
    const actions = new Set();
    for (;;) {
      stage = 'permission or confirmation';
      await allow.or(confirm).first().waitFor({ timeout: 16000 });
      await wait(700);
      const done = await confirm.isVisible();
      const target = done ? confirm : allow;
      const label = (await target.innerText()).match(/^(Allow trading|Agree to the fee|Allow stops|Confirm|Hold to long)/i)?.[0];
      assert.ok(label && !actions.has(label));
      actions.add(label);
      report('before', label, 'submits', submits, JSON.stringify(await stateOfReview(page)));
      stage = 'automatic focus on ' + label;
      assert.ok(await target.evaluate((b) => b === document.activeElement));
      await flat();
      stage = 'press ' + label;
      if (done) {
        assert.ok(actions.has('Allow trading'));
        assert.equal(submits, 2);
        assert.equal((await ask('/order-history')).length, 0);
        if (held) await heldEnter(page);
        else await page.keyboard.press('Enter', { delay: home ? 1600 : 60 });
        break;
      }
      if (held) await heldEnter(page, confirm);
      else await page.keyboard.press('Enter');
      await wait(2500);
      report('after', label, 'submits', submits, JSON.stringify(await stateOfReview(page)));
      await scope.getByRole('button', { name: new RegExp('^' + label) }).waitFor({ state: 'hidden', timeout: 10000 });
    }
    stage = 'entry and stop';
    let positions, orders;
    for (let i = 0; i < 40; i++) {
      positions = await ask('/positions');
      orders = await ask('/open-orders');
      if (positions.length && orders.length) break;
      await wait(500);
    }
    assert.equal(positions.length, 1);
    assert.equal(positions[0].symbol, 'BTC-PERP');
    assert.equal(orders.length, 1);
    assert.equal(orders[0].trigger.role, 'stop_loss');
    assert.ok(parseMoneyUnits(positions[0].size) > 0n);
    assert.equal(parseMoneyUnits(orders[0].remaining), parseMoneyUnits(positions[0].size));
    assert.equal((await ask('/order-history')).filter((h) => !h.order.trigger && !h.order.reduceOnly).length, 1);
    report('first Ctrl+K order, one entry, stop matches', home ? 'Home' : 'desk', 'submits including permissions', submits);
    if (held) {
      const counts = await page.evaluate(() => window.enterCounts);
      report('held Enter counts', JSON.stringify(counts));
      assert.deepEqual(counts, { repeats: 18, allow: 1, confirm: 1 });
    }
    if (marks) {
      stage = 'visible prices';
      const { checkMarks } = await import('./brave-marks.mjs');
      await checkMarks(page, ask, venueUrl, load, failures, cycle);
    }
    stage = 'close';
    await page.addInitScript(() => {
      let at;
      new MutationObserver(() => {
        if (!at && document.querySelector('#root .topbar button[aria-label=Scan]')) at = performance.now();
      }).observe(document, { subtree: true, childList: true });
      window.addEventListener(
        'click',
        (e) => {
          if (!e.target.closest?.('.rowActions button')) return;
          const delay = Math.round(e.timeStamp - at);
          setTimeout(() => {
            window.rowPress = { delay, prevented: e.defaultPrevented, trusted: e.isTrusted };
          }, 0);
        },
        true,
      );
    });
    const f = await import('../../apps/customer/tests/real-app/next-front.mjs');
    await page.goto(pro);
    await f.expectFront(page, 'next');
    const a = f.closeAll(page, 'BTC-PERP');
    assert.ok((await f.review(a)).sends);
    await f.send(a);
    assert.equal((await f.answer(a)).result, 'accepted');
    await flat();
    assert.equal(errors, 0);
    report('closed, flat', home ? 'Home' : 'desk');
  } catch (e) {
    if (stage === 'close') report('last position row press', JSON.stringify(await page.evaluate(() => window.rowPress).catch(() => null)));
    report('failed', stage, 'submits', submits, 'errors', errors, JSON.stringify(await stateOfReview(page).catch(() => null)));
    throw e;
  }
}

async function run(test, dimensions) {
  const [width, height, deviceScaleFactor] = dimensions;
  report('start', test, ...dimensions);
  let context;
  const issuesAtStart = failures.length;
  try {
    context = await launch({ width, height, deviceScaleFactor });
    context.setDefaultTimeout(20000);
    if (test === 'navigation') {
      const page = await context.newPage();
      await page.bringToFront();
      await timing(page);
      await load(page);
      try {
        await cycle(page);
      } catch (e) {
        report('cold switch error', ...trace(e));
        failures.push('cold switch ' + width);
      }
      await nativeShortcut(page);
      try {
        await checkKeys(page);
      } catch (e) {
        report('Ctrl+K error', ...trace(e));
        failures.push('Ctrl+K ' + width);
      }
      // A real reload has no film parameters. Compare the same first press on both paths.
      for (const entry of ['reload', 'film', 'reload', 'film', 'reload', 'film', 'film+500ms']) {
        report('entry', entry);
        if (entry === 'reload') await page.reload({ waitUntil: 'domcontentloaded' });
        else await page.goto(pro, { waitUntil: 'domcontentloaded' });
        await page.locator('#root .topbar button[aria-label=Scan]').first().waitFor();
        if (entry === 'film+500ms') await wait(500);
        try {
          await cycle(page);
        } catch (e) {
          failures.push('first switch ' + width + ' ' + entry);
          report('first switch error', entry, ...trace(e));
        }
      }
    } else {
      const person = {
        email: 'desk-' + randomBytes(8).toString('hex') + '@local-test.invalid',
        password: 'TEST-' + randomBytes(12).toString('base64url') + '-9a',
        fullName: 'TEST Windows Desk',
        dob: '14061992',
      };
      await preCreateLocalAccount(
        null,
        customerUrl,
        venueUrl,
        outboxPath,
        null,
        person,
        async (page, ask) => {
          await page.bringToFront();
          assert.ok(parseMoneyUnits((await ask('/balances')).find((b) => b.asset.startsWith('USDC')).free) > 0n);
          if (test === 'soak') await session(page, 120);
          else if (test === 'native') {
            await foregroundMatrix(page);
            await session(page, 1);
          } else await firstTrade(page, ask, test === 'Home', test === 'held', test === 'marks');
        },
        context,
      );
    }
    report(failures.length === issuesAtStart ? 'passed' : 'completed with failures', test, ...dimensions);
  } catch (e) {
    report('FAILED', test, ...dimensions, ...trace(e));
    failures.push(test + ' ' + width);
  } finally {
    await context?.close().catch(() => {});
  }
}

const screens = [
  [1366, 663, 1],
  [1536, 730, 1.25],
  [1280, 615, 1.5],
  [5120, 1290, 1],
  [4096, 1047, 1.25],
  [3413, 855, 1.5],
  [1920, 953, 1],
];
if (process.argv[2] === 'soak') await run('soak', screens[3]);
else if (process.argv[2] === 'marks') {
  const { withLine } = await import('./brave-marks.mjs');
  await withLine(() => run('marks', screens[3]));
} else if (process.argv[2] === 'keyboard') {
  for (const screen of screens) await run('held', screen);
} else {
  await run('native', screens[0]);
  await run('Home', screens[1]);
  for (const screen of screens) await run('navigation', screen);
  for (const screen of screens) await run('desk', screen);
}
report('finished', JSON.stringify(failures));
if (failures.length) process.exitCode = 1;
