// Separate from the recorded walks. Each test uses a fresh local Windows profile with Brave's own browser defaults.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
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
const paired = process.argv[3] === 'paired';
const inspectCard = process.argv[3] === 'preview';
const investigate = process.argv[3] === 'investigate';
const tracing = process.argv[2] === 'soak' && process.argv[3] === 'layout';
const endurance = tracing || (process.argv[2] === 'soak' && process.argv[3] === 'endurance');
const production = process.argv[2] === 'soak' && (endurance || process.argv[3] === 'production' || investigate || inspectCard);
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
const digest = (body) => createHash('sha256').update(body).digest('hex');
async function load(page, expected) {
  if (production && expected === undefined) expected = digest(fs.readFileSync('apps/customer/dist/index.html'));
  const start = Date.now();
  const navigation = await page.goto(pro, { waitUntil: 'domcontentloaded' });
  if (expected) {
    const received = digest(await navigation.body());
    report('served index', received);
    assert.equal(received, expected);
  }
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
  if (expected) {
    assert.deepEqual(
      [metrics.width, metrics.height, metrics.dpr, metrics.focused, metrics.brave, metrics.headless],
      [5120, 1440, 1, true, true, false],
    );
  }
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
async function nativeShortcut(page, query, newTab = false) {
  assert.ok(!query || ['eth', 'sol'].includes(query));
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
    if (${newTab ? '$true' : '$false'}) {
      [System.Windows.Forms.SendKeys]::SendWait('^t')
      exit 0
    }
    [System.Windows.Forms.SendKeys]::SendWait('^k')
    Start-Sleep -Milliseconds 1200
    if (!(Test-BraveForeground)) {exit 6}
    if ('${query ?? ''}' -ne '') {[System.Windows.Forms.SendKeys]::SendWait('${query ?? ''}')}
  `,
    ],
    { timeout: 20000, windowsHide: true, stdio: 'ignore' },
  );
  const [status] = await once(ps, 'exit');
  const attempt = { status };
  await wait(1000);
  if (newTab) {
    assert.equal(status, 0);
    return;
  }
  const result = await page.evaluate(() => ({
    received: window.ctrlSeen,
    focused: document.hasFocus(),
    search: !!document.querySelector('dialog[open] .cmdPanel input[role=combobox]:focus'),
  }));
  report('Windows Ctrl+K', attempt.status, JSON.stringify(result));
  if (query) {
    assert.equal(attempt.status, 0);
    return;
  }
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

async function warmSearch(page) {
  const root = fs.mkdtempSync(path.join(os.homedir(), 'search-builds-'));
  const choice = path.join(process.env.LOCAL_STACK_STATE, 'customer-dist.json');
  const builds = {};
  for (const [arm, source] of Object.entries({ parent: 'search-parent', candidate: 'apps/customer/dist' })) {
    const dir = path.join(root, arm);
    fs.cpSync(source, dir, { recursive: true });
    builds[arm] = { dir, hash: digest(fs.readFileSync(path.join(dir, 'index.html'))) };
  }
  assert.notEqual(builds.parent.hash, builds.candidate.hash);
  let errors = 0,
    feed;
  page.on('pageerror', () => errors++);
  page.on('websocket', (ws) => {
    const url = new URL(ws.url());
    if (url.pathname !== '/ws/stream' || url.host !== new URL(customerUrl).host) return;
    const counts = feed;
    ws.on('framereceived', ({ payload }) => {
      try {
        const { ch, data } = JSON.parse(String(payload));
        if (Object.hasOwn(counts, ch) && data?.type && data.type !== 'status') counts[ch]++;
      } catch {
        /* Only count market updates. */
      }
    });
  });
  await monitor(page);
  const order = ['parent', 'candidate', 'candidate', 'parent'];
  const starts = { parent: 0, candidate: 0 };
  for (const [index, arm] of order.entries()) {
    await page.goto('about:blank');
    const block = index + 1;
    feed = { book: 0, marks: 0, trades: 0, candles: 0 };
    report('block', block, arm);
    fs.writeFileSync(choice, JSON.stringify({ path: builds[arm].dir }));
    await load(page, builds[arm].hash);
    await page.waitForFunction(
      () => document.querySelector('.topbar [data-goes=account]') && document.querySelectorAll('[data-box]').length >= 9,
    );
    await wait(2000);
    const plots = await page.evaluate(
      () =>
        [...document.querySelectorAll('.plot')].filter(
          (el) => el.checkVisibility() && el.querySelector('canvas')?.width && /\d/.test(el.querySelector('.ohlc b')?.textContent ?? ''),
        ).length,
    );
    for (let turn = 1; turn <= 14; turn++) {
      await measureSearch(page, turn, false, { block, arm, phase: turn <= 2 ? 'startup' : 'repeat' });
      await wait(350);
    }
    const start = starts[arm];
    const pauses = [0, 0, 50, 50, 125, 125, 125, 125, 50, 50, 0, 0];
    for (let i = start; i < start + 6; i++) {
      await measureSearch(page, i + 1, false, { block, arm, phase: 'persistence', pause: pauses[i] });
      await wait(350);
    }
    starts[arm] += 6;
    await cycle(page);
    await chart(page);
    const before = await page.evaluate(() => ({ count: window.plotTrial.frames, at: performance.now() }));
    await wait(20000);
    const idle = await page.evaluate(
      ({ count, at }) => ({
        frames: window.plotTrial.frames - count,
        ms: performance.now() - at,
        foreground: document.visibilityState === 'visible' && document.hasFocus(),
      }),
      before,
    );
    report('idle check', JSON.stringify({ block, arm, ...idle }));
    await measureSearch(page, 2, false, { block, arm, phase: 'idle' });
    await wait(350);
    await measureSearch(page, 1, false, { block, arm, phase: 'immediate' });
    if (start === 6) await openSettledPrice(page, block, arm);
    const account = await page.locator('.topbar [data-goes=account]').count();
    report('block-end', JSON.stringify({ block, arm, plots, errors, account, ...feed }));
    if (!account || errors || !Object.values(feed).some(Boolean)) failures.push('desk ' + block);
  }
}

async function openSettledPrice(page, block, arm) {
  await wait(350);
  await page.keyboard.press('Control+k');
  await page.locator('dialog[open] .cmdPanel input[role=combobox]:focus').waitFor({ timeout: 5000 });
  await page.keyboard.type('so');
  await wait(125);
  await page.keyboard.type('l');
  await wait(1200);
  const card = page.locator('dialog[open] .cmdPanel button.pricecard').filter({ has: page.locator('b small', { hasText: /^SOL$/ }) });
  const clicked = await card.click({ timeout: 2000 }).then(
    () => true,
    () => false,
  );
  const selected =
    clicked &&
    (await page
      .waitForFunction(
        () =>
          !document.querySelector('dialog[open] .cmdPanel') &&
          document.querySelector('[data-box=chart1] .chart')?.dataset.market === 'SOL-PERP',
        null,
        { timeout: 4000 },
      )
      .then(
        () => true,
        () => false,
      ));
  report('open price', JSON.stringify({ block, arm, clicked, selected }));
  if (!selected) failures.push(arm + ' click');
  if (await page.locator('dialog[open] .cmdPanel').isVisible()) await page.keyboard.press('Escape');
}

async function measureSearch(page, turn, native, label) {
  const observeCard = inspectCard || label?.phase === 'persistence' || (endurance && label?.phase !== 'diagnostic');
  const input = 'dialog[open] .cmdPanel input[role=combobox]:focus';
  const query = turn % 2 ? 'eth' : 'sol';
  await page.evaluate(
    ({ input, query, observeCard, instrument, capture }) => {
      const stamp = (name) => {
        if (capture) performance.mark('desk-probe-' + name);
      };
      const m = (window.searchTrial = { keys: 0, inputs: 0, misdirected: 0, correctPrefix: true, trusted: true, query });
      const shown = (el) => {
        if (!el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      };
      let firstCard;
      const frame = () => {
        if (m !== window.searchTrial || m.stopped || (m.after && !observeCard) || performance.now() - m.open > 30000) return;
        const el = document.querySelector(input);
        m.lastFrame = performance.now();
        let exact = false;
        const sampleStart = performance.now();
        if (el && m.focus == null) stamp('read');
        if (shown(el)) {
          if (m.focus == null) stamp('visible');
          m.checkStart ??= sampleStart - m.open;
          m.focus ??= performance.now() - m.open;
          if (m.key && el.value.length) m.feedback ??= performance.now() - m.key;
          if (el.value === query && m.key) {
            const card = document.querySelector('dialog[open] .cmdPanel button.pricecard');
            const symbol = card?.querySelector('b small');
            const quote = card?.querySelector('strong');
            exact =
              symbol?.textContent.trim() === query.toUpperCase() &&
              /\d/.test(quote?.firstChild?.textContent ?? '') &&
              shown(card) &&
              shown(symbol) &&
              shown(quote);
            const reason = exact
              ? 'ok'
              : !card
                ? 'no card'
                : symbol?.textContent.trim() !== query.toUpperCase()
                  ? 'ticker'
                  : !/\d/.test(quote?.firstChild?.textContent ?? '')
                    ? 'no quote'
                    : !shown(card)
                      ? 'card hidden'
                      : !shown(symbol)
                        ? 'ticker hidden'
                        : 'quote hidden';
            m.states ??= [];
            if (reason !== m.states.at(-1)?.[0] && m.states.length < 10) m.states.push([reason, performance.now() - m.key]);
            if (observeCard) {
              const quick = document.querySelector('.chartPreview');
              const ticker = query.toUpperCase();
              const heading = quick?.querySelector('b')?.textContent?.trim();
              const label = heading === ticker + ' Perp';
              const plotted = quick?.querySelector('.chart[data-market]')?.dataset.market === ticker + '-PERP';
              const contract = card?.querySelector(':scope > div > small')?.textContent?.trim().startsWith('Perpetual · ');
              const preview = label && plotted && contract ? ticker : quick ? 'other' : 'none';
              m.identity = { label, plotted, contract };
              const hasChart = !!quick?.querySelector('canvas')?.width;
              const name = reason + ' / ' + preview + ' / ' + hasChart;
              m.transitions ??= [];
              if (name !== m.transitions.at(-1)?.[0] && m.transitions.length < 10) m.transitions.push([name, performance.now() - m.key]);
              if (exact && !firstCard) firstCard = card;
              if (firstCard) m.sameCard = (m.sameCard ?? true) && firstCard === card;
              if (preview === query.toUpperCase() && hasChart) {
                m.previewAt ??= performance.now() - m.key;
                m.previewFrames = (m.previewFrames ?? 0) + 1;
                if (exact) m.bothFrames = (m.bothFrames ?? 0) + 1;
              }
              m.latest = reason;
              m.finalPreview = preview === query.toUpperCase() && hasChart;
              m.observedThrough = performance.now() - m.key;
            }
            if (exact && !m.after) {
              const now = performance.now();
              m.first ??= now - m.key;
              if (m.prior) {
                stamp('answer');
                m.after = now - m.key;
                m.afterLast = now - m.last;
                m.card = symbol.textContent.trim();
              }
            }
          }
        }
        m.prior = exact;
        requestAnimationFrame(frame);
      };
      const controller = new AbortController();
      const opts = { capture: true, signal: controller.signal };
      window.addEventListener(
        'focusin',
        (e) => {
          if (m.open && e.target.matches?.(input)) {
            stamp('focus');
            m.domFocus ??= performance.now() - m.open;
          }
        },
        opts,
      );
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.ctrlKey && e.key.toLowerCase() === 'k') {
            m.open = e.timeStamp;
            m.openDispatch = performance.now() - m.open;
            stamp('open');
            if (instrument) {
              m.scene = {
                openAt: Date.now(),
                frame: window.plotTrial.frames,
                foreground: document.hasFocus() && !document.hidden,
                pro: document.querySelector('.topbar .active')?.ariaLabel === 'Pro desk',
                boxes: document.querySelectorAll('[data-box]').length,
                nodes: document.getElementsByTagName('*').length,
                area: document.querySelector('.workArea')?.getElementsByTagName('*').length,
                plots: document.querySelectorAll('.plot').length,
                canvases: document.getElementsByTagName('canvas').length,
                hover: !!document.querySelector('.workArea:hover'),
                proHover: !!document.querySelector('.topbar .active:hover'),
                inert: !!document.querySelector('.workArea')?.inert,
                dialogs: document.querySelectorAll('dialog[open]').length,
              };
            }
            m.timings = [];
            m.prefixAt = [];
            m.released = [];
            m.trusted &&= e.isTrusted;
            requestAnimationFrame(frame);
            return;
          }
          if (!m.open || e.key.length !== 1 || e.ctrlKey) return;
          m.keys++;
          stamp('letter');
          m.trusted &&= e.isTrusted;
          if (!e.target.matches?.(input)) m.misdirected++;
          m.key ??= e.timeStamp;
          m.last = e.timeStamp;
          m.timings.push([e.timeStamp - m.key, performance.now() - m.key]);
        },
        opts,
      );
      window.addEventListener(
        'input',
        (e) => {
          if (e.target.matches?.(input)) {
            m.inputs++;
            m.prefixAt.push(performance.now() - m.key);
            m.trusted &&= e.isTrusted;
            m.correctPrefix &&= e.target.value === query.slice(0, m.inputs);
          }
        },
        opts,
      );
      window.addEventListener(
        'keyup',
        (e) => {
          if (m.key && e.key.length === 1 && !e.ctrlKey) m.released.push(performance.now() - m.key);
        },
        opts,
      );
      window.stopTrial = () => {
        m.stopped = true;
        controller.abort();
      };
    },
    { input, query, observeCard, instrument: tracing, capture: label?.phase === 'trace' },
  );
  try {
    if (native) await nativeShortcut(page, query);
    else {
      await page.keyboard.press('Control+k');
      await page.locator(input).waitFor({ timeout: 6000 });
      if (label?.pause) {
        await page.keyboard.type(query.slice(0, 2));
        await wait(label.pause);
        await page.keyboard.type(query.slice(2));
      } else if (label?.offset != null) await phaseKeys(page, label, query);
      else await page.keyboard.type(query);
    }
    if (observeCard) await wait(700);
    await page.waitForFunction(() => !!window.searchTrial.after, null, { timeout: 6000 }).catch(() => {});
  } finally {
    const sample = await page.evaluate((input) => {
      window.stopTrial();
      const value = document.querySelector(input)?.value;
      const focusedInk = !!document.activeElement?.closest('dialog.ink[open]');
      const closes = window.readCloses?.();
      return { focusedInk, closes, ...window.searchTrial, length: value?.length ?? 0, match: value === window.searchTrial.query };
    }, input);
    report('key-result', JSON.stringify({ ...label, turn, native, ...sample }));
    if (observeCard) {
      const preview = sample.transitions?.some(([v]) => v.endsWith(' / ' + sample.query.toUpperCase() + ' / true'));
      const continuous = sample.states?.length === 1 && sample.states[0][0] === 'ok';
      const actionable =
        sample.latest === 'ok' &&
        (await page
          .locator('dialog[open] .cmdPanel button.pricecard')
          .click({ trial: true, timeout: 1500 })
          .then(
            () => true,
            () => false,
          ));
      report(
        'persistence',
        JSON.stringify({ turn, ...label, preview, continuous, sameCard: sample.sameCard, last: sample.latest, actionable }),
      );
      if (endurance && (!sample.finalPreview || !(sample.bothFrames >= 2))) failures.push('settled preview ' + turn);
      if (!actionable) failures.push((label.arm ?? label.phase) + ' actionability ' + turn);
      if (sample.latest === 'ok' && sample.sameCard !== true) failures.push('remounted ' + turn);
      if (sample.latest === 'ok' && turn % 6 === 0) {
        const week = page.locator('dialog[open] .cmdPanel .inkline .tabs button').filter({ hasText: /^1W$/ }).first();
        const clicked = await week.click({ timeout: 2000 }).then(
          () => true,
          () => false,
        );
        await wait(300);
        const active = clicked && (await week.getAttribute('aria-pressed', { timeout: 1000 }).catch(() => null)) === 'true';
        const same =
          (await page
            .locator('dialog[open] .cmdPanel button.pricecard b small')
            .first()
            .textContent({ timeout: 1000 })
            .catch(() => null)) === query.toUpperCase();
        report('range', JSON.stringify({ turn, ...label, clicked, active, same }));
        if (!active || !same) failures.push('one week ' + turn);
      }
      if (sample.latest !== 'ok' || !preview || !continuous) failures.push((label?.arm ?? '') + ' persistent card ' + turn);
    }
    if (production || paired) {
      for (const metric of ['focus', 'feedback', 'after']) {
        if (!(sample[metric] >= 0 && sample[metric] <= 100))
          failures.push((label?.arm ?? '') + ' ' + (label?.phase ?? 'session') + ' ' + turn + ' ' + metric + ' limit');
      }
      if (sample.card !== sample.query.toUpperCase() || sample.domFocus == null) failures.push('identity or focus ' + turn);
    }
    if (
      !sample.match ||
      !sample.correctPrefix ||
      sample.keys !== 3 ||
      sample.inputs !== 3 ||
      sample.misdirected ||
      !sample.trusted ||
      !sample.after
    )
      failures.push('key or answer ' + turn);
    let presses = 0;
    while (presses < 2 && (await page.locator('dialog[open] .cmdPanel').isVisible())) {
      await page.keyboard.press('Escape');
      presses++;
    }
    await page.locator('dialog[open] .cmdPanel').waitFor({ state: 'hidden', timeout: 3000 });
    if (observeCard) {
      const restored = await page.evaluate(
        () => !document.querySelector('.chartPreview') && !document.querySelector('dialog[open] .cmdPanel'),
      );
      report('escape', JSON.stringify({ turn, ...label, presses, restored }));
      if (presses !== 1 || !restored) failures.push((label.arm ?? label.phase) + ' escape ' + turn);
    }
    if (paired || (production && (endurance || investigate || sample.focus > 100 || sample.after > 100 || label?.phase === 'diagnostic'))) {
      const frames = await page.evaluate(() =>
        window.slowFrames.filter((f) => f.at + f.duration >= window.searchTrial.open && f.at <= window.searchTrial.lastFrame),
      );
      report('slow frames', JSON.stringify({ turn, ...label, frames }));
    }
  }
}
async function groups(page, turn) {
  const link = async (id, group) => {
    const button = page.locator('[data-pick="' + id + '"]:visible').first();
    await button.click({ timeout: 3000 });
    await page
      .locator('.linkRow:visible button[aria-label^="Group ' + group + ',"]')
      .first()
      .click({ timeout: 3000 });
    await page.keyboard.press('Escape');
    await button.locator('[data-link="' + group + '"]').waitFor({ state: 'attached', timeout: 3000 });
  };
  await link('chart2', 2);
  await link('watchlist1', 2);
  for (const symbol of ['ETH', 'BTC']) {
    const from = Date.now();
    await page
      .locator('.watchrow[data-goes="coin ' + symbol + '-PERP"]:visible')
      .first()
      .click({ timeout: 3500 });
    const matched = await page
      .waitForFunction(
        (symbol) => {
          const chart = document.querySelector('[data-box=chart2] .chart');
          return (
            chart?.dataset.market === symbol + '-PERP' &&
            chart.querySelector('.ohlc b')?.getBoundingClientRect().width > 0 &&
            /\d/.test(chart.querySelector('.ohlc b').textContent)
          );
        },
        symbol,
        { timeout: 7000 },
      )
      .then(
        () => true,
        () => false,
      );
    const others = await page.evaluate(() =>
      ['chart1', 'chart3', 'ticket1'].map(
        (id) => document.querySelector('[data-box="' + id + '"] :is(.chart,.ticket)')?.dataset.market === 'BTC-PERP',
      ),
    );
    report('group', JSON.stringify({ turn, symbol, ms: Date.now() - from, matched, others }));
    if (!matched || !others.every(Boolean)) failures.push('group target ' + turn);
  }
  await link('watchlist1', 1);
  await link('chart2', 1);
}
async function monitor(page) {
  await page.addInitScript(() => {
    window.slowFrames = [];
    if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
      new PerformanceObserver((entries) => {
        for (const e of entries.getEntries()) {
          const ms = (v) => Math.round(v * 10) / 10;
          window.slowFrames.push({
            at: ms(e.startTime),
            duration: ms(e.duration),
            render: e.renderStart ? ms(e.renderStart - e.startTime) : null,
            layout: e.styleAndLayoutStart ? ms(e.styleAndLayoutStart - e.startTime) : null,
            scripts: e.scripts
              .map((s) => [
                s.invokerType,
                ms(s.duration),
                ms(s.forcedStyleAndLayoutDuration),
                s.sourceCharPosition,
                s.sourceURL?.match(/assets\/([\w.-]+\.js)/)?.[1] ?? null,
              ])
              .sort((a, b) => b[1] - a[1])
              .slice(0, 3),
          });
        }
        window.slowFrames = window.slowFrames.slice(-15);
      }).observe({ type: 'long-animation-frame' });
    }
    const s = (window.plotTrial = { changes: {}, long: 0, frames: 0, maxGap: 0 });
    let prev = {},
      last;
    const frame = (t) => {
      if (document.hidden) {
        last = undefined;
      } else if (last) {
        s.frames++;
        const gap = t - last;
        if (gap > 33.34) s.long++;
        s.maxGap = Math.max(s.maxGap, gap);
      }
      last = t;
      requestAnimationFrame(frame);
    };
    document.addEventListener('visibilitychange', () => {
      last = undefined;
    });
    requestAnimationFrame(frame);
    setInterval(() => {
      if (document.hidden || document.querySelector('.topbar .active')?.ariaLabel !== 'Pro desk') {
        prev = {};
        return;
      }
      const next = {};
      for (const el of document.querySelectorAll('[data-box] .chart[data-market] .ohlc')) {
        if (!el.getBoundingClientRect().width || !el.querySelector('b')) continue;
        const key = el.closest('[data-box]').dataset.box + '_' + el.closest('.chart').dataset.market;
        const price = [...el.querySelectorAll('b')].map((b) => b.textContent).join('|');
        next[key] = price;
        if (prev[key] && prev[key] !== price) s.changes[key] = (s.changes[key] ?? 0) + 1;
      }
      s.plots = Object.keys(next).length;
      prev = next;
    }, 1000);
  });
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
async function quote(page, price, timeout = 12000) {
  return page
    .waitForFunction(
      (price) =>
        [...document.querySelectorAll('.watchrow[data-goes="coin BTC-PERP"] > span')].some(
          (el) => el.getBoundingClientRect().width > 0 && el.innerText.replace(/[$,\s]/g, '').replace(/\.0+$/, '') === price,
        ),
      price,
      { timeout },
    )
    .then(
      () => true,
      () => false,
    );
}

async function checkReturn(page, feed) {
  await load(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await page.evaluate(() => {
    window.deskVisibility = [];
    document.addEventListener('visibilitychange', () => window.deskVisibility.push([document.visibilityState, Date.now()]));
  });
  const origin = await page.evaluate(() => performance.timeOrigin);
  const verifyMark = async (price, prior = 0) => {
    const start = Date.now();
    while (Date.now() - start < 25000 && !(feed.lastSocket > prior && feed.lastBTC === price)) await wait(50);
    const socketMs = Date.now() - start;
    const seen = await quote(page, price, 7000);
    const correct = feed.lastSocket > prior && feed.lastBTC === price;
    report('return price', JSON.stringify({ price, prior, socketMs, seen, correct, ms: Date.now() - start, ...feed }));
    if (!correct || !seen) failures.push('stream and view ' + price);
  };
  await mark('60100');
  await verifyMark('60100');
  const { interruptTestStream } = await import('./brave-marks.mjs');
  for (const [n, hiddenPrice, resumePrice, cutPrice, nextPrice] of [
    [1, '60200', '60300', '60400', '60500'],
    [2, '59800', '59900', '60100', '60200'],
  ]) {
    const before = feed.marks;
    const open = page.context().pages();
    await nativeShortcut(page, undefined, true);
    const added = page
      .context()
      .pages()
      .filter((t) => !open.includes(t));
    const state = () => page.evaluate(() => [document.visibilityState, document.hasFocus()]);
    const hidden = await state();
    report('tab switch', JSON.stringify({ n, hidden, newTabs: added.length }));
    const start = Date.now();
    await mark(hiddenPrice);
    await wait(33000);
    await mark(resumePrice);
    await wait(32000);
    const still = await state();
    const delta = feed.marks - before;
    const back = Date.now();
    await page.bringToFront();
    const seen = await quote(page, resumePrice);
    const ms = Date.now() - back;
    const returned = await state();
    const transitions = await page.evaluate(() => window.deskVisibility.slice(-2));
    report('tab return', JSON.stringify({ n, still, returned, delta, ms, seen, transitions, away: back - start }));
    if (
      hidden[0] !== 'hidden' ||
      still[0] !== 'hidden' ||
      returned[0] !== 'visible' ||
      !seen ||
      transitions[0]?.[0] !== 'hidden' ||
      transitions[1]?.[0] !== 'visible' ||
      transitions[1]?.[1] - transitions[0]?.[1] < 65000
    )
      failures.push('background ' + n);
    for (const tab of added) await tab.close();
    await measureSearch(page, n, false);
    const last = feed.lastSocket;
    const closed = feed.closed;
    const connections = await interruptTestStream(() => mark(cutPrice));
    const at = Date.now();
    const view = quote(page, cutPrice).then((seen) => ({ seen, ms: Date.now() - at }));
    await verifyMark(cutPrice, last);
    report(
      'recovery',
      JSON.stringify({ n, connections, last, now: feed.lastSocket, closed: feed.closed - closed, view: await view, ms: Date.now() - at }),
    );
    if (!connections || feed.closed <= closed || !(await view).seen) failures.push('line ' + n);
    await mark(nextPrice);
    await verifyMark(nextPrice, last);
    await measureSearch(page, n + 2, false);
    await chart(page);
    if (!(await page.evaluate((t) => t === performance.timeOrigin, origin))) failures.push('reload ' + n);
  }
  report('return complete', JSON.stringify(feed));
}

async function lifecycle(page, feed) {
  await load(page);
  const cdp = await page.context().newCDPSession(page);
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  const change = async (windowState) => cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState } });
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  const origin = await page.evaluate(() => {
    window.realTransitions = [];
    for (const type of ['visibilitychange', 'freeze', 'resume', 'focus', 'blur']) {
      const target = type === 'focus' || type === 'blur' ? window : document;
      target.addEventListener(type, (e) => window.realTransitions.push([type, e.isTrusted, document.visibilityState, Date.now()]));
    }
    return performance.timeOrigin;
  });
  const state = () =>
    page.evaluate(() => ({
      visible: document.visibilityState,
      focused: document.hasFocus(),
      events: window.realTransitions,
      origin: performance.timeOrigin,
    }));
  const enter = async (mode) => {
    await page.evaluate(() => {
      window.realTransitions = [];
    });
    if (mode === 'minimize') await change('minimized');
    else await nativeShortcut(page, undefined, true);
    await wait(1200);
    const s = await state();
    const bounds = (await cdp.send('Browser.getWindowBounds', { windowId })).bounds.windowState;
    report('away', JSON.stringify({ mode, bounds, ...s }));
    if (mode === 'minimize' && bounds !== 'minimized') failures.push('did not minimize');
  };
  await mark('60100');
  assert.ok(await quote(page, '60100'));
  for (const [mode, first, latest, n] of [
    ['minimize', '60200', '60300', 1],
    ['freeze', '60400', '60500', 2],
  ]) {
    try {
      await enter(mode);
      const start = Date.now();
      if (mode === 'freeze') await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
      await mark(first);
      await wait(33000);
      await mark(latest);
      await wait(32000);
      const at = Date.now();
      if (mode === 'freeze') await cdp.send('Page.setWebLifecycleState', { state: 'active' });
      else await change('normal');
      await page.bringToFront();
      const seen = await quote(page, latest);
      const ms = Date.now() - at;
      const s = await state();
      report('resumed', JSON.stringify({ mode, seen, ms, away: at - start, ...s, ...feed }));
      const began = s.events.find(
        ([event, trusted, v]) => trusted && (mode === 'minimize' ? event === 'visibilitychange' && v === 'hidden' : event === 'freeze'),
      );
      const ended = s.events.find(
        ([event, trusted, v, t]) =>
          trusted && t > began?.[3] && (mode === 'minimize' ? event === 'visibilitychange' && v === 'visible' : event === 'resume'),
      );
      if (!began || !ended || ended[3] - began[3] < 64000 || !seen || s.origin !== origin || s.visible !== 'visible')
        failures.push(mode + ' observation');
      await measureSearch(page, n, false);
      await chart(page);
      const after = n === 1 ? '59800' : '59900';
      await mark(after);
      const next = await quote(page, after);
      report('after return', JSON.stringify({ mode, next }));
      if (!next) failures.push(mode + ' subsequent quote');
    } catch (e) {
      failures.push(mode + ' exercise');
      report('lifecycle error', mode, ...trace(e));
      await cdp.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
      await change('normal').catch(() => {});
      await page.bringToFront();
    }
  }
}

let phaseCDP, sendNative, moveDone;
async function isolateSearch(page, feed, attempt) {
  await page.addInitScript(() => {
    window.marketTrack = [];
    const Base = window.WebSocket;
    window.WebSocket = class extends Base {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          const at = performance.now();
          if (typeof e.data !== 'string' || !e.data.includes('"marks"') || !e.data.includes('"BTC-PERP"')) return;
          try {
            const { ch, data } = JSON.parse(e.data);
            const value = Number(data?.marks?.['BTC-PERP']);
            if (ch !== 'marks' || ![59900, 60300].includes(value)) return;
            window.marketTrack.push([value, at]);
            performance.mark('desk-probe-price');
          } catch {}
        });
      }
    };
    window.keyTrack = [];
    for (const type of ['keydown', 'input', 'keyup'])
      window.addEventListener(
        type,
        (e) => {
          if (type === 'input' && !e.target.matches('input[role=combobox]')) return;
          if (type !== 'input' && (!/^[estohl]$/.test(e.key) || e.ctrlKey)) return;
          window.keyTrack.push([type, e.timeStamp, performance.now(), e.isTrusted]);
          performance.mark('desk-probe-' + type);
        },
        true,
      );
  });
  await load(page);
  assert.equal(await page.locator('[data-box]').count(), 30);
  await page.waitForFunction(() => document.querySelector('.topbar [data-goes=account]'));
  await chart(page);
  await wait(2500);
  const origin = await page.evaluate(() => performance.timeOrigin);
  let turn = 0,
    tick = 0;
  const price = () => (++tick % 2 ? '60300' : '59900');
  await page.evaluate(() => {
    window.readCloses = () =>
      [1, 2, 3].map((id) => {
        const field = [...document.querySelectorAll('[data-box=chart' + id + '] .chart[data-market="BTC-PERP"] .ohlc i')].find(
          (el) => el.textContent.trim() === 'C',
        );
        return Number(field?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '')) || 0;
      });
  });
  phaseCDP = await page.context().newCDPSession(page);
  const windows = await keyboard(page);
  sendNative = windows.type;
  const events = [];
  phaseCDP.on('Tracing.dataCollected', (batch) => {
    for (const e of batch.value) if (e.name.startsWith('desk-probe-') || e.dur >= 400) events.push(e);
  });
  async function test(arm, offset, phase, block) {
    const id = ++turn,
      target = offset === 'quiet' ? null : price();
    await wait(350);
    const before = feed.marks;
    await page.evaluate(() => {
      window.marketTrack = [];
      window.keyTrack = [];
    });
    if (phase === 'trace') {
      events.length = 0;
      await phaseCDP.send('Tracing.start', {
        categories: '-*,devtools.timeline,blink.user_timing,toplevel,cc,benchmark',
        transferMode: 'ReportEvents',
      });
    }
    moveDone = offset === 'opening' ? mark(target) : null;
    try {
      await measureSearch(page, id, false, { phase, arm, offset, block, move: !!target, target });
    } finally {
      if (phase === 'trace') {
        const done = new Promise((r) => phaseCDP.once('Tracing.tracingComplete', r));
        await phaseCDP.send('Tracing.end');
        await done;
        summarize(events, id);
      }
      if (moveDone) await moveDone;
      const data = await page.evaluate(
        (origin) => ({
          market: window.marketTrack,
          keys: window.keyTrack,
          alive: performance.timeOrigin === origin,
          charts: document.querySelectorAll('.plot').length,
          panels: document.querySelectorAll('[data-box]').length,
          front: document.hasFocus() && !document.hidden,
          closes: window.readCloses(),
        }),
        origin,
      );
      const marks = feed.marks - before;
      report('phase-state', JSON.stringify({ id, arm, offset, phase, block, target, marks, ...data }));
      if (
        !data.alive ||
        data.charts !== 12 ||
        data.panels !== 30 ||
        !data.front ||
        marks !== Number(!!target) ||
        (target && (feed.lastBTC !== target || !data.closes.every((v) => Math.abs(v - Number(target)) <= 1)))
      )
        failures.push('market state ' + id);
    }
  }
  try {
    for (const arm of ['serial', 'queue', 'native']) await attempt(arm + ' prime', () => test(arm, 'quiet', 'prime', 0));
    await cycle(page);
    await chart(page);
    await groups(page, 1);
    // Additional diagnostic only, on a separate profile from the unchanged production comparison.
    const begun = Date.now();
    const until = (ms) => wait(Math.max(0, begun + ms - Date.now()));
    const tickOnce = async () => {
      const target = price();
      await mark(target);
      if (!(await quote(page, target, 6000)) || feed.lastBTC !== target) failures.push('between searches ' + tick);
    };
    for (let step = 0; step <= 24; step++) {
      await until(step * 30000);
      const arm = ['serial', 'native', 'native', 'serial'][step % 4];
      const offset = ['opening', 35, 'opening', 35, 0, 'quiet', 'quiet', 0][step % 8];
      report(
        'steady-turn',
        JSON.stringify({
          step,
          arm,
          offset,
          at: Date.now() - begun,
          frames: await page.evaluate(() => window.plotTrial.frames),
          marks: feed.marks,
          trades: feed.trades,
          book: feed.book,
          candles: feed.candles,
        }),
      );
      await attempt('steady ' + step, () => test(arm, offset, 'steady', step));
      if (step === 24) break;
      if (step % 6 === 5) {
        await cycle(page);
        await chart(page);
      }
      await until(step * 30000 + 10000);
      await attempt('update during reading', tickOnce);
      if (step === 11)
        await attempt('replace stream', async () => {
          const { interruptTestStream } = await import('./brave-marks.mjs');
          const last = feed.lastSocket,
            before = feed.closed;
          const connections = await interruptTestStream(() => mark('60500'));
          const seen = await quote(page, '60500', 25000);
          const sameDoc = await page.evaluate((t) => t === performance.timeOrigin, origin);
          report(
            'steady-return',
            JSON.stringify({ connections, seen, sameDoc, changed: feed.lastSocket > last, closed: feed.closed > before }),
          );
          if (!connections || !seen || feed.lastSocket <= last || feed.closed <= before || !sameDoc) failures.push('replacement socket');
        });
      await until(step * 30000 + 20000);
      await attempt('second update during reading', tickOnce);
    }
    report('steady-end', JSON.stringify({ elapsed: Date.now() - begun, turn, tick }));
    if (Date.now() - begun < 720000 || turn !== 28 || tick !== 67) failures.push('steady length');
  } finally {
    windows.stop();
  }
  report('feed final', JSON.stringify(feed));
  if (feed.errors || !(await page.locator('.topbar [data-goes=account]').count())) failures.push('desk');
}
function summarize(events, id) {
  const anchor = events.find((e) => e.name === 'desk-probe-keydown');
  if (!anchor) {
    report('no anchor', id);
    return;
  }
  const { ts, pid, tid } = anchor;
  const ms = (n) => Math.round(n / 100) / 10;
  const rows = [],
    other = {};
  for (const e of events) {
    const t = ms(e.ts - ts);
    if (t < -250 || t > 420) continue;
    const d = ms(e.dur || 0);
    const main = e.pid === pid && e.tid === tid;
    if (!main) {
      if (
        /^(RasterTask|DrawFrame|PaintImage|Commit|SubmitCompositorFrame|ActivateLayerTree|Display::DrawAndSwap|LayerTreeHostImpl::DrawLayers)$/.test(
          e.name,
        )
      ) {
        const a = (other[e.name] ??= [0, 0, 0]);
        a[0]++;
        a[1] += Math.round(d);
        a[2] = Math.max(a[2], d);
      }
      continue;
    }
    if (
      e.name.startsWith('desk-probe-') ||
      (/^(UpdateLayoutTree|Paint|PrePaint|Layerize|Layout|EventDispatch|RunMicrotasks|Commit|UpdateLayerTree|TimerFire|FireAnimationFrame|AnimationFrame|FunctionCall|BeginMainThreadFrame|ThreadControllerImpl::RunTask|RunTask|LocalFrameView::RunStyleAndLayoutLifecyclePhases)$/.test(
        e.name,
      ) &&
        d >= 1) ||
      (d >= 9 && /^[a-zA-Z0-9_:.]+$/.test(e.name))
    ) {
      rows.push([t, e.name, d, e.name === 'EventDispatch' ? e.args?.data?.type : null]);
    }
  }
  rows.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < rows.length; i += 65)
    report('phase-trace', JSON.stringify({ id, i, rows: rows.slice(i, i + 65), other: i ? {} : other }));
}
async function keyboard(page) {
  await page.bringToFront();
  const browser = await page.context().browser().newBrowserCDPSession();
  const { processInfo } = await browser.send('SystemInfo.getProcessInfo');
  await browser.detach();
  const browserId = processInfo.find((p) => p.type === 'browser')?.id;
  assert.ok(Number.isSafeInteger(browserId) && browserId > 0);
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
      [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint owner);'
    $browser=Get-Process -Id ${browserId}
    if($browser.ProcessName -ne 'brave') {exit 4}
    [Console]::WriteLine('ready')
    while ($null -ne ($word=[Console]::ReadLine())) {
      if (($word -ne 'eth') -and ($word -ne 'sol')) {exit 5}
      [uint32]$owner=0
      [void][Test.Foreground]::GetWindowThreadProcessId([Test.Foreground]::GetForegroundWindow(),[ref]$owner)
      if ($owner -ne $browser.Id) { [Console]::WriteLine('refused');continue }
      [System.Windows.Forms.SendKeys]::SendWait($word)
      [Console]::WriteLine('sent')
    }
 `,
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 1020000 },
  );
  const { createInterface } = await import('node:readline');
  const lines = createInterface({ input: ps.stdout })[Symbol.asyncIterator]();
  assert.equal((await lines.next()).value, 'ready');
  return {
    type: async (query) => {
      assert.ok(['eth', 'sol'].includes(query));
      ps.stdin.write(query + '\r\n');
      assert.equal((await lines.next()).value, 'sent');
    },
    stop: () => ps.stdin.end(),
  };
}
async function phaseKeys(page, label, query) {
  if (label.target && label.offset !== 'opening') {
    moveDone = mark(label.target);
    if (label.offset) await wait(label.offset);
  }
  if (label.arm === 'native') return sendNative(query);
  if (label.arm === 'serial') return page.keyboard.type(query);
  const keys = [];
  for (const key of query) {
    const upper = key.toUpperCase();
    for (const type of ['keyDown', 'keyUp'])
      keys.push(
        phaseCDP.send('Input.dispatchKeyEvent', {
          type,
          key,
          code: 'Key' + upper,
          windowsVirtualKeyCode: upper.charCodeAt(0),
          ...(type === 'keyDown' ? { text: key, unmodifiedText: key } : {}),
        }),
      );
  }
  await Promise.all(keys);
}

async function session(page, minutes) {
  let errors = 0,
    frames = 0;
  page.on('pageerror', () => errors++);
  const feed = { sockets: 0, closed: 0, errors: 0, book: 0, marks: 0, trades: 0, candles: 0 };
  page.on('websocket', (ws) => {
    const stream = new URL(ws.url());
    if (stream.pathname !== '/ws/stream' || stream.host !== new URL(customerUrl).host) return;
    const socket = ++feed.sockets;
    ws.on('close', () => feed.closed++);
    ws.on('socketerror', () => feed.errors++);
    ws.on('framereceived', ({ payload }) => {
      frames++;
      try {
        const { ch, data } = JSON.parse(String(payload));
        if (ch === 'marks' && data?.marks?.['BTC-PERP']) {
          if (tracing) feed.lastAt = Date.now();
          feed.lastSocket = socket;
          feed.lastBTC = String(data.marks['BTC-PERP']).replace(/\.0+$/, '');
        }
        if (['book', 'marks', 'trades', 'candles'].includes(ch) && data?.type && data.type !== 'status') feed[ch]++;
      } catch {
        /* Count transport frames separately from usable market data. */
      }
    });
  });
  await timing(page);
  await monitor(page);
  if (inspectCard) {
    await load(page);
    await chart(page);
    await wait(2000);
    for (const [i, pause] of [0, 0, 50, 50, 125, 125, 125, 125, 50, 50, 0, 0].entries()) {
      await measureSearch(page, i + 1, false, { phase: 'card', pause });
      await wait(350);
    }
    report('practice stream', JSON.stringify({ errors, ...feed }));
    assert.equal(errors, 0);
    return;
  }
  if (investigate) {
    await load(page);
    await chart(page);
    await wait(2000);
    await measureSearch(page, 1, false, { phase: 'initial' });
    for (const [i, seconds] of [5, 15, 30, 60, 120, 300].entries()) {
      await cycle(page);
      await chart(page);
      await wait(seconds * 1000);
      const change = mark(i % 2 ? '60300' : '59900');
      await measureSearch(page, 2 * i + 2, false, { phase: 'idle', seconds });
      await change;
      await wait(350);
      await measureSearch(page, 2 * i + 3, false, { phase: 'immediate', seconds });
      report('practice stream', JSON.stringify({ errors, ...feed }));
    }
    assert.equal(errors, 0);
    return;
  }
  if (minutes === 'lifecycle') {
    await lifecycle(page, feed);
    assert.equal(errors, 0);
    return;
  }
  if (minutes === 'return') {
    await checkReturn(page, feed);
    assert.equal(errors, 0);
    return;
  }
  const attempt = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      failures.push(name);
      report('probe-failure', name, ...trace(e));
      await page.keyboard.press('Escape').catch(() => {});
    }
  };
  if (tracing) {
    await isolateSearch(page, feed, attempt);
    assert.equal(errors, 0);
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  for (const phase of ['first', 'warm']) {
    report('startup', phase);
    await load(page);
    await attempt(phase + ' search', () => measureSearch(page, phase === 'first' ? -1 : 0, phase === 'first', { phase }));
    const price = phase === 'first' ? '60100' : '60200';
    await attempt(phase + ' quote', async () => {
      const before = Date.now();
      await mark(price);
      const seen = await quote(page, price);
      report('first driven quote', phase, seen, Date.now() - before, feed.lastBTC);
      if (!seen) failures.push('startup mark ' + phase);
    });
  }
  const origin = await page.evaluate(() => performance.timeOrigin);
  const verify = async (price, prior, at) => {
    const view = quote(page, price, 30000).then((seen) => ({ seen, ms: Date.now() - at }));
    while (Date.now() - at < 30000 && !(feed.lastSocket > prior && feed.lastBTC === price)) await wait(25);
    const socket = feed.lastSocket;
    const ok = socket > prior && feed.lastBTC === price;
    const socketMs = Date.now() - at;
    const shown = await view;
    report('reconnect quote', JSON.stringify({ price, prior, socket, ok, socketMs, shown }));
    if (!ok || !shown.seen) failures.push('recovery ' + price);
    return socket;
  };
  let ticks = 0,
    failedTicks = 0,
    hold = false;
  const timer = setInterval(() => {
    if (!hold) mark(++ticks % 2 ? '60300' : '59900').catch(() => failedTicks++);
  }, 30000);
  timer.unref();
  const from = Date.now();
  const end = from + minutes * 60000;
  let turns = 0,
    priorFrames = 0,
    priorUpdates = 0;
  for (;;) {
    try {
      const turn = turns + 1;
      report('turn', turn, 'at', Date.now() - from);
      if (turn === 13)
        await attempt('stream reconnect', async () => {
          hold = true;
          try {
            const { interruptTestStream } = await import('./brave-marks.mjs');
            const prior = feed.lastSocket,
              closed = feed.closed;
            const cut = Date.now();
            const connections = await interruptTestStream(() => mark('60500'));
            const resumed = Date.now();
            const socket = await verify('60500', prior, resumed);
            const at = Date.now();
            await mark('59800');
            const next = await verify('59800', prior, at);
            const sameDoc = await page.evaluate((t) => t === performance.timeOrigin, origin);
            report(
              'reconnected',
              JSON.stringify({ connections, prior, closed: feed.closed - closed, socket, next, sameDoc, cutMs: resumed - cut }),
            );
            if (!connections || feed.closed <= closed || socket !== next || !sameDoc) failures.push('replacement socket');
          } finally {
            hold = false;
          }
        });
      await attempt('search ' + turn, () => measureSearch(page, turn, turn === 25, { phase: 'session' }));
      await attempt('workspace ' + turn, () => cycle(page));
      await chart(page);
      if (turn % 3 === 1) await attempt('group ' + turn, () => groups(page, turn));
      const { metrics } = await cdp.send('Performance.getMetrics');
      const perf = Object.fromEntries(
        metrics.filter((m) => ['JSHeapUsedSize', 'Nodes', 'Documents', 'JSEventListeners'].includes(m.name)).map((m) => [m.name, m.value]),
      );
      report('perf', JSON.stringify({ turn, ...perf, ...(await page.evaluate(() => window.plotTrial)) }));
    } catch (e) {
      report('session failure', turns + 1, ...trace(e), JSON.stringify(await stateOfReview(page)));
      failures.push('session controls ' + (turns + 1));
      await page.keyboard.press('Escape');
    }
    const sample = await page.evaluate(() => ({
      doc: document.visibilityState,
      origin: performance.timeOrigin,
      focused: document.hasFocus(),
      heapMiB: Math.round(performance.memory.usedJSHeapSize / 1048576),
      panels: document.querySelectorAll('[data-box]').length,
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      account: !!document.querySelector('.topbar [data-goes=account]'),
      stuck: !!document.querySelector('.topbar')?.closest('[inert]'),
    }));
    const updates = feed.book + feed.marks + feed.trades + feed.candles;
    report('stream', JSON.stringify(feed));
    report('session', ++turns, Math.floor((Date.now() - from) / 1000), 's', JSON.stringify({ ...sample, errors, frames }));
    if (
      sample.origin !== origin ||
      !sample.focused ||
      sample.doc !== 'visible' ||
      !sample.account ||
      sample.stuck ||
      sample.overflow ||
      errors
    )
      failures.push('session view ' + turns);
    if (turns > 1 && frames === priorFrames) failures.push('session socket ' + turns);
    if (turns > 1 && updates === priorUpdates) failures.push('no market updates ' + turns);
    priorUpdates = updates;
    priorFrames = frames;
    if (Date.now() >= end) break;
    await wait(Math.max(0, Math.min(end, from + turns * 300000) - Date.now()));
  }
  clearInterval(timer);
  report('mark ticks', ticks, 'failed', failedTicks);
  if (failedTicks || feed.marks < 10) failures.push('TEST stream');
  report('session complete', Math.floor((Date.now() - from) / 1000), 's', turns, 'cycles');
  if (production) {
    if (turns !== 25 || Date.now() - from < 7200000) failures.push('session length');
    report('session verdict', JSON.stringify(failures));
    if (failures.some((f) => f.endsWith(' limit'))) {
      for (let turn = 1; turn <= 16; turn++) {
        if (turn % 4 === 1) await attempt('diagnostic cycle ' + turn, () => cycle(page));
        await attempt('diagnostic search ' + turn, () => measureSearch(page, turn, turn === 8 || turn === 15, { phase: 'diagnostic' }));
        await wait(350);
      }
    }
    if (endurance) await attempt('settled SOL click', () => openSettledPrice(page, turns, 'endurance'));
  }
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
    if (test === 'soak' || test === 'search')
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
        if (['/venue/session/start', '/venue/prepare', '/venue/submit'].some((p) => url.pathname.endsWith(p))) {
          failures.push('blocked order route');
          return route.abort();
        }
        return route.continue();
      });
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
          if (test === 'soak' || test === 'search') {
            if (test === 'search') await warmSearch(page);
            else if (process.argv[3] === 'lifecycle') await session(page, 'lifecycle');
            else if (process.argv[3] === 'return') await session(page, 'return');
            else await session(page, 120);
            for (const path of ['/positions', '/open-orders', '/order-history']) assert.equal((await ask(path)).length, 0);
            report('zero positions, open orders and order history');
          } else if (test === 'native') {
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
if (process.argv[2] === 'search') await run('search', [5120, 1440, 1]);
else if (process.argv[2] === 'soak') {
  const { withLine } = await import('./brave-marks.mjs');
  await withLine(async () => {
    if (investigate) {
      const child = spawn(process.execPath, ['tooling/strangers/brave-visibility.mjs', 'series'], { stdio: 'inherit', timeout: 360000 });
      const [code] = await once(child, 'exit');
      if (code !== 0) failures.push('return checks');
    }
    await run('soak', [5120, 1440, 1]);
    if (production && !investigate && !inspectCard && !endurance) {
      for (const [mode, delay] of [
        ['ordinary', 0],
        ['freeze', 0],
        ['freeze', 650],
      ]) {
        report('separate signed-out case', mode, delay);
        const child = spawn(process.execPath, ['tooling/strangers/brave-visibility.mjs', mode, String(delay)], {
          stdio: 'inherit',
          timeout: 180000,
        });
        const [code] = await once(child, 'exit');
        if (code !== 0) failures.push(mode + ' ' + delay);
      }
    }
  });
} else if (process.argv[2] === 'marks') {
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
