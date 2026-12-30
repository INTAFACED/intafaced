// Separate from the recorded walks. Each test uses a fresh local Windows profile with Brave's own browser defaults.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const { customerUrl, venueUrl } = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'));
assert.equal(process.platform, 'win32');
assert.ok(process.env.WINDOWS_BRAVE);
for (const url of [customerUrl, venueUrl]) assert.ok(['localhost', '127.0.0.1'].includes(new URL(url).hostname));
const pro = customerUrl + '/trade/futures?from=film&layout=pro&place=positions';
const report = (...args) => console.log('[home-test]', ...args);
const failures = [];
const trace = (e) => [
  e.name,
  e.stack
    ?.split('\n')
    .find((x) => /brave-width\.mjs:/.test(x))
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
  return await chromium.launchPersistentContext(dir, {
    ...opts,
    headless: false,
    ignoreDefaultArgs: true,
    args: ['--remote-debugging-pipe', '--user-data-dir=' + dir, '--no-first-run', '--no-default-browser-check', 'about:blank'],
  });
}
const profile = { width: Number(process.argv[2]), height: Number(process.argv[2]) === 1366 ? 663 : 1335, deviceScaleFactor: 1 };
let blocked = 0;
async function fresh(test, fn, anonymous = false) {
  let ctx, page;
  try {
    ctx = await launch(profile);
    if (!anonymous)
      await ctx.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
        if (/\/venue\/submit/.test(url.pathname)) {
          blocked++;
          return route.abort();
        }
        return route.continue();
      });
    page = await ctx.newPage();
    await page.bringToFront();
    page.setDefaultTimeout(15000);
    await fn(page);
  } catch (e) {
    report(
      test,
      'failed',
      ...trace(e),
      await page
        ?.evaluate(() => ({ tour: !!document.querySelector('.ar'), path: location.pathname, events: window.eventsAt }))
        .then(JSON.stringify)
        .catch(() => null),
    );
    failures.push(test);
  } finally {
    await ctx?.close();
  }
}

async function instrument(page) {
  await page.addInitScript(() => {
    const ms = () => Math.round(performance.now());
    const t = (window.stamps = {});
    const measurements = (window.measure = []);
    // Never read a user's text or typed values. Only elapsed time, browser geometry and compiled symbol names.
    const measure = (key, receiver, fn, args) => {
      const start = performance.now(),
        result = Reflect.apply(fn, receiver, args),
        total = performance.now() - start;
      if (total >= 0.8 && measurements.length < 500) {
        const names = (new Error().stack || '')
          .split('\n')
          .slice(3, 7)
          .map((line) => line.match(/at ([a-zA-Z_$0-9.]+) /)?.[1] ?? 'anonymous')
          .join('.');
        const tag = receiver instanceof Element ? receiver.tagName : 'win';
        const box =
          receiver instanceof Element
            ? receiver
                .closest('[data-box]')
                ?.getAttribute('data-box')
                ?.replace(/[^a-z]/g, '')
            : '';
        measurements.push([Math.round(start), Math.round(total * 10) / 10, key, tag, box || '-', names]);
      }
      return result;
    };
    for (const [proto, keys] of [
      [
        Element.prototype,
        [
          'clientWidth',
          'clientHeight',
          'scrollHeight',
          'scrollWidth',
          'scrollTop',
          'scrollLeft',
          'getBoundingClientRect',
          'getAnimations',
          'getClientRects',
        ],
      ],
      [HTMLElement.prototype, ['offsetHeight', 'offsetLeft', 'offsetTop', 'offsetWidth']],
      [window, ['getComputedStyle']],
    ]) {
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(proto, key);
        if (!d?.configurable) continue;
        if (d.get)
          Object.defineProperty(proto, key, {
            ...d,
            get: function () {
              return measure(key, this, d.get, []);
            },
          });
        else if (typeof d.value === 'function')
          Object.defineProperty(proto, key, {
            ...d,
            value: function (...args) {
              return measure(key, this, d.value, args);
            },
          });
      }
    }
    t.firstRows = null;
    t.firstChart = null;
    t.firstScanner = null;
    window.frames = [];
    window.slow = [];
    const scan = () => document.querySelector('#root .topbar button[aria-label=Scan]');
    const rows = () => document.querySelector('.scanner tr[data-market]');
    const mark = new MutationObserver(() => {
      const b = scan();
      if (!b) return;
      t.shown ??= ms();
      if (!t.firstChart && document.querySelector('.plot .ohlc b')) t.firstChart = ms();
      if (!t.firstScanner && document.querySelector('.scanner')) t.firstScanner = ms();
      if (!t.firstRows && rows()) t.firstRows = ms();
      if (!t.active && b.getAttribute('aria-pressed') === 'true') {
        t.active = ms();
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            t.frame = ms();
          }),
        );
      }
      if (t.active && !t.rows && rows()) {
        t.rows = ms();
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            t.painted = ms();
          }),
        );
        mark.disconnect();
      }
    });
    mark.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed'] });
    for (const type of ['pointerdown', 'click'])
      window.addEventListener(
        type,
        (e) => {
          if (e.target.closest?.('.topbar button')?.ariaLabel !== 'Scan') return;
          t[type] = Math.round(e.timeStamp);
          t[type + 'Received'] = ms();
          t.trusted = e.isTrusted;
          setTimeout(() => {
            t.prevented = e.defaultPrevented;
          }, 0);
        },
        true,
      );
    if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
      new PerformanceObserver((list) => {
        for (const f of list.getEntries()) {
          window.frames.push(
            [
              f.startTime,
              f.duration,
              f.blockingDuration,
              f.renderStart,
              f.styleAndLayoutStart,
              f.scripts.reduce((s, k) => s + k.duration, 0),
              f.scripts.reduce((s, k) => s + k.forcedStyleAndLayoutDuration, 0),
            ].map(Math.round),
          );
        }
      }).observe({ type: 'long-animation-frame', buffered: true });
    }
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.slow.push([Math.round(e.startTime), Math.round(e.duration)]);
    }).observe({ type: 'longtask', buffered: true });
  });
}
async function scan(page, method) {
  const nav = Date.now();
  await page.goto(pro, { waitUntil: 'domcontentloaded' });
  const start = Date.now();
  const scan = page.locator('#root .topbar button[aria-label=Scan]').first();
  if (method === 'point') {
    const hit = await page.waitForFunction(() => {
      const b = document.querySelector('#root .topbar button[aria-label=Scan]');
      if (!b || b.disabled || document.querySelector('#desk-frame,#film-held')) return false;
      const { x, y, width, height } = b.getBoundingClientRect(),
        center = [x + width / 2, y + height / 2];
      return b.contains(document.elementFromPoint(...center)) ? center : false;
    });
    await page.mouse.click(...(await hit.jsonValue()));
  } else {
    await scan.waitFor();
    await scan.click();
  }
  const activated = await page
    .waitForFunction(() => document.querySelector('.topbar .active')?.ariaLabel === 'Scan', null, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  const end = Date.now();
  const data = await page
    .waitForFunction(() => window.stamps.painted && document.querySelector('.scanner tr[data-market]')?.offsetWidth, null, {
      timeout: 5000,
    })
    .then(
      () => true,
      () => false,
    );
  await wait(160);
  const m = await page.evaluate(
    ({ start, end }) => {
      const t = window.stamps;
      const origin = performance.timeOrigin;
      const resources = performance
        .getEntriesByType('resource')
        .filter((x) => new URL(x.name).pathname.endsWith('.js') && x.startTime <= (t.painted || end - origin));
      return {
        start: Math.round(start - origin),
        end: Math.round(end - origin),
        ...t,
        dom: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd),
        firstPaint: Math.round(performance.getEntriesByType('paint')[0]?.startTime),
        js: resources.length,
        lastJS: Math.round(Math.max(0, ...resources.map((x) => x.responseEnd))),
        rowsNow: document.querySelectorAll('.scanner tr[data-market]').length,
        slow: window.slow.slice(0, 16),
        reads: window.measure.filter((x) => x[0] <= (t.painted || end - origin)),
        assets: resources
          .filter((e) => /Scanner|Book|Chart|Markets|FlowTools/i.test(e.name))
          .map((e) => [
            new URL(e.name).pathname.split('/').pop().split('-')[0].slice(0, 32),
            Math.round(e.startTime),
            Math.round(e.responseEnd),
          ]),
        frames: window.frames.slice(0, 10),
        brave: !!navigator.brave,
        focus: document.hasFocus(),
        visible: document.visibilityState,
      };
    },
    { start, end },
  );
  m.chartLayout = Math.round(
    m.reads.filter((x) => x[0] >= m.pointerdown && x[2] === 'clientWidth' && x[4] === 'chart').reduce((s, x) => s + x[1], 0),
  );
  m.layout = Math.round(m.reads.filter((x) => x[0] >= m.pointerdown).reduce((s, x) => s + x[1], 0));
  delete m.reads;
  report(
    'scan',
    version,
    method,
    JSON.stringify({
      navToStart: start - nav,
      originalMs: end - start,
      activated,
      data,
      chartLayout: m.chartLayout,
      layout: m.layout,
      active: m.active - m.pointerdown,
      paint: m.painted - m.pointerdown,
      firstScanner: m.firstScanner,
      firstChart: m.firstChart,
      rows: m.rowsNow,
    }),
  );
  assert.ok(activated && data && m.trusted && !m.prevented && m.focus && m.visible === 'visible' && m.brave && m.rowsNow > 0);
}
const paths = {
  before: path.join(os.homedir(), 'width-parent-' + process.env.GITHUB_RUN_ID),
  after: path.join(os.homedir(), 'width-candidate-' + process.env.GITHUB_RUN_ID),
};
fs.cpSync('apps/customer/dist', paths.after, { recursive: true, errorOnExist: true, force: false });
for (const [key, dir] of Object.entries(paths)) fs.writeFileSync(path.join(dir, 'width-check.txt'), key);
const select = path.join(process.env.LOCAL_STACK_STATE, 'customer-dist.json');
async function checkPanels(page) {
  await page.waitForFunction(
    () => [...document.querySelectorAll('.box:not([hidden]) .plot')].filter((el) => el.offsetWidth > 0).length >= 9,
  );
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.box:not([hidden]) .plot')]
      .filter((el) => el.offsetWidth > 0)
      .every((el) => el.querySelector('canvas')?.width > 0 && el.querySelector('.ohlc b')),
  );
  const result = await page.evaluate(() => {
    const charts = [...document.querySelectorAll('.box:not([hidden]) .plot')].filter((el) => el.offsetWidth > 0);
    return {
      count: charts.length,
      overflow: document.documentElement.scrollWidth - innerWidth,
      wrong: charts.filter(
        (el) =>
          !el.querySelector('canvas')?.width ||
          !el.querySelector('.ohlc b') ||
          (el.clientWidth >= 440 && !el.closest('.chart').querySelector('.tools')),
      ).length,
    };
  });
  report('charts', version, JSON.stringify(result));
  assert.equal(result.wrong, 0);
  assert.ok(result.count >= 9 && result.overflow <= 0);
}
let version;
for (const method of ['auto', 'point', 'point', 'auto', 'auto', 'point', 'point', 'auto']) {
  for (version of method === 'point' ? ['after', 'before'] : ['before', 'after']) {
    fs.writeFileSync(select, JSON.stringify({ path: paths[version] }));
    assert.equal(await (await fetch(customerUrl + '/width-check.txt')).text(), version);
    await fresh(
      'scan ' + version + ' ' + method,
      async (page) => {
        await instrument(page);
        await scan(page, method);
        if (method === 'auto') await scan(page, 'warm');
        await checkPanels(page);
      },
      true,
    );
  }
}
report('failed', JSON.stringify(failures));
assert.equal(blocked, 0);
assert.equal(failures.length, 0);
