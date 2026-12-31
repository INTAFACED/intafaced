// Standalone, one opening and one Review. Only aggregate timings and fixed predicates leave the disposable practice profile.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { preCreateLocalAccount } from './windows-replay.mjs';
import { withLine } from './brave-marks.mjs';
import { parseMoneyUnits } from './money-units.mjs';

const report = (name, facts) => console.log('[desk-clock]', name, JSON.stringify(facts));
const local = (url) => ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
const digest = (data) => createHash('sha256').update(data).digest('hex');
const ticketSel = '[data-box="ticket1"] .ticket[data-market="BTC-PERP"]';
let stage = 'practice',
  permissions = false,
  permissionPosts = 0,
  submits = 0,
  blocked = 0,
  errors = 0,
  context;

// The navigation clock and the request clock both live in this document.
function instrument() {
  performance.setResourceTimingBufferSize(12000);
  const tasks = [],
    timeline = [],
    times = {},
    start = performance.timeOrigin;
  const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));
  observer.observe({ type: 'longtask', buffered: true });
  const visible = (el) =>
    el && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.offsetWidth > 0 && el.offsetHeight > 0;
  let prior = '',
    foreground = true,
    confirms = 0;
  const opening = () => {
    const charts = [...document.querySelectorAll('.boxes [data-box] .boxHost>.chart[data-market]')];
    const priced = charts.filter((c) => {
      const close = [...c.querySelectorAll('.ohlc i')].find((i) => i.textContent.trim() === 'C')?.nextElementSibling;
      return c.querySelector('.plot canvas')?.width && visible(close) && /[0-9]/.test(close.textContent);
    });
    const btc = priced.filter((c) => c.dataset.market === 'BTC-PERP').length;
    const at = performance.now();
    if (btc) times.btc ??= at;
    if (btc >= 3) times.btcThree ??= at;
    const now = [charts.length, priced.length, btc].join('/');
    if (now !== prior && timeline.length < 60) {
      timeline.push([at, charts.length, priced.length, btc]);
      prior = now;
    }
    if (priced.length === 12 && btc >= 3) {
      times.all = at;
      return;
    }
    if (at < 90000) requestAnimationFrame(opening);
  };
  requestAnimationFrame(opening);
  const reviewButton = '[data-box="ticket1"] button.cta[type=submit]';
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (!e.target.closest(reviewButton) || !e.isTrusted) return;
      times.down ??= performance.now();
      times.dispatch ??= times.down - e.timeStamp;
      requestAnimationFrame(read);
    },
    true,
  );
  window.addEventListener(
    'click',
    (e) => {
      if (e.target.closest(reviewButton)) times.click ??= performance.now();
      if (e.target.closest('dialog.review .confirmFoot button[data-opening]')) confirms++;
    },
    true,
  );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) foreground = false;
  });
  window.addEventListener('blur', () => {
    if (times.btc) foreground = false;
  });
  function read() {
    const dialog = document.querySelector('dialog.review[open]');
    if (visible(dialog)) {
      times.dialog ??= performance.now();
      if (/Checking/.test(dialog.textContent)) times.checking ??= performance.now();
      const button = dialog.querySelector('.confirmFoot button[data-opening]');
      const statement = dialog.querySelector('.statement');
      const facts = dialog.querySelector('.facts');
      if (visible(button) && visible(statement) && visible(facts)) {
        times.facts ??= performance.now();
        if (button.disabled) times.disabled ??= performance.now();
      }
      if (
        visible(button) &&
        visible(statement) &&
        visible(facts) &&
        /Confirm\s+(buy|long)/i.test(button.textContent) &&
        /BTC/i.test(dialog.textContent) &&
        /auto.sell/i.test(dialog.textContent) &&
        /56,?000/.test(dialog.textContent)
      ) {
        times.terms ??= performance.now();
        if (!button.matches(':disabled,[aria-disabled=true]')) {
          const r = button.getBoundingClientRect();
          if (button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) {
            times.enabled ??= performance.now();
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                times.twoFrames = performance.now();
              }),
            );
            return;
          }
        }
      }
    }
    if (performance.now() - times.down < 45000) requestAnimationFrame(read);
  }
  const round = (n) => Math.round(n * 10) / 10;
  const span = (a, b) => {
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
    const ms = tasks.map((t) => Math.max(0, Math.min(b, t.startTime + t.duration) - Math.max(a, t.startTime))).filter(Boolean);
    return { elapsed: round(b - a), tasks: ms.length, overlap: round(ms.reduce((sum, v) => sum + v, 0)), max: round(Math.max(0, ...ms)) };
  };
  window.proClock = {
    times,
    snapshot() {
      tasks.push(...observer.takeRecords());
      const requests = performance.getEntriesByType('resource').filter((e) => new URL(e.name).pathname.endsWith('/venue/preview'));
      const origin = times.down;
      const req = requests.find((e) => e.responseEnd >= origin) ?? requests.at(-1);
      const rel = (n) => (Number.isFinite(origin) ? round(n - origin) : null);
      const ready = times.enabled;
      return {
        screen: [innerWidth, innerHeight, devicePixelRatio],
        brave: !!navigator.brave,
        headed: !navigator.userAgent.includes('HeadlessChrome'),
        focused: document.hasFocus() && !document.hidden,
        foreground,
        panels: document.querySelectorAll('[data-box]').length,
        pro: document.querySelector('.topbar .active')?.ariaLabel === 'Pro desk',
        at: round(performance.now()),
        firstBTC: times.btc && round(times.btc),
        threeBTC: times.btcThree && round(times.btcThree),
        all: times.all && round(times.all),
        timeline: timeline.map((a) => a.map(round)),
        opening: span(0, times.all ?? performance.now()),
        confirms,
        dispatch: times.dispatch != null ? round(times.dispatch) : null,
        down: origin && round(origin),
        review: Object.fromEntries(
          ['click', 'dialog', 'checking', 'facts', 'disabled', 'terms', 'enabled', 'twoFrames']
            .filter((k) => times[k] != null)
            .map((k) => [k, rel(times[k])]),
        ),
        preview: requests.map((e) => ({
          start: rel(e.startTime),
          end: rel(e.responseEnd),
          ms: round(e.duration),
          status: e.responseStatus,
        })),
        total: span(origin, ready),
        before: span(origin, req?.startTime),
        network: span(req?.startTime, req?.responseEnd),
        responseToTerms: span(req?.responseEnd, times.terms),
        termsToReady: span(times.terms, ready),
        sameDocument: start === performance.timeOrigin,
      };
    },
  };
}
async function measure(page, ask, site) {
  page.setDefaultTimeout(30000);
  page.on('pageerror', () => errors++);
  const funds = async () => parseMoneyUnits((await ask('/balances')).find((b) => b.asset.startsWith('USDC')).free);
  const before = await funds();
  const safety = async () => {
    const flat = await Promise.all(['/positions', '/open-orders', '/order-history'].map(async (url) => (await ask(url)).length === 0));
    const unchanged = (await funds()) === before;
    report('practice checks', { flat, unchanged, permissionPosts, submits, blocked, errors });
    assert.ok(flat.every(Boolean) && unchanged && submits === 0 && blocked === 0 && errors === 0);
  };
  const snapshot = () => page.evaluate(() => window.proClock?.snapshot());
  const ticket = page.locator(ticketSel);
  const dialog = page.locator('dialog.review[open]');
  const draft = () =>
    ticket.evaluate((t) => {
      const numeric = (label) => Number(t.querySelector('[data-label="' + label + '"] input')?.value.replaceAll(',', ''));
      return (
        t.querySelector('.side .long[aria-pressed=true]') != null &&
        t.querySelector('.unitNow')?.textContent.trim() === 'USDC' &&
        numeric('Size') === 100 &&
        numeric('Auto-sell price') === 56000 &&
        [...t.querySelectorAll('label')].some((l) => /Auto.sell/i.test(l.textContent) && l.querySelector('input:checked'))
      );
    });
  try {
    stage = 'funded simulator';
    assert.ok(before > 0n);
    await safety();
    await page.bringToFront();
    await page.addInitScript(instrument);
    stage = 'navigate';
    const expected = digest(fs.readFileSync('apps/customer/dist/index.html'));
    const navigation = await page.goto(site + '/trade/futures?from=film&layout=pro&place=positions', { waitUntil: 'domcontentloaded' });
    const served = digest(await navigation.body());
    assert.equal(served, expected);
    report('served production index', { served });
    stage = 'chart count';
    await page.waitForFunction(() => window.proClock.times.all || performance.now() > 90000, null, { timeout: 100000 });
    const opening = await snapshot();
    report('opening', opening);
    assert.ok(
      opening.headed && opening.focused && opening.brave && opening.pro && opening.panels === 30 && opening.screen.join() === '5120,1440,1',
    );
    assert.ok(await page.locator('[data-money-mode=test]').count());
    stage = 'empty ticket setup';
    const unit = ticket.locator('button.unitNow[aria-label="Size in"]');
    await unit.waitFor();
    const review = ticket.locator('button.cta[type=submit]').filter({ hasText: /^Review/ });
    const allow = ticket.locator('button.cta[type=button]').filter({ hasText: /^(Allow trading|Agree to the fee|Allow stops)/i });
    await allow.or(review).first().waitFor();
    // Only synthetic permission setup with an empty ticket. No prepare or submit is allowed once drafting begins.
    for (let step = 0; step < 3 && !(await review.isVisible()); step++) {
      await allow.waitFor();
      assert.ok(await ticket.evaluate((t) => !t.querySelector('.unitPick')?.closest('.field')?.querySelector('input')?.value));
      const action = await allow.innerText();
      const exact = allow.filter({ hasText: action });
      permissions = true;
      try {
        await exact.click();
        await exact.waitFor({ state: 'hidden' });
        await allow.or(review).first().waitFor();
      } finally {
        permissions = false;
      }
    }
    await review.waitFor();
    await safety();
    stage = 'quote unit';
    if ((await unit.textContent()).trim() !== 'USDC') {
      await unit.click();
      await ticket.locator('[role=option][data-unit=quote]').click();
    }
    stage = 'size and protection';
    const size = ticket.locator('[data-label="Size"] input');
    await size.fill('100');
    const protect = ticket
      .locator('label')
      .filter({ hasText: /Auto.sell/i })
      .locator('input[type=checkbox]')
      .first();
    if (!(await protect.isChecked())) await protect.check();
    const stop = ticket.locator('[data-label="Auto-sell price"] input');
    await stop.fill('56000');
    await stop.blur();
    stage = 'valid draft';
    await page.waitForFunction(
      (sel) => document.querySelector(sel + ' button.cta[type=submit]:enabled:not([aria-disabled=true])'),
      ticketSel,
    );
    assert.ok(await draft());
    report('draft', { btc: true, long: true, quote100: true, protected: true, stop56000: true });
    stage = 'open review';
    await review.click();
    stage = 'review ready';
    await page.waitForFunction(() => window.proClock.times.twoFrames, null, { timeout: 48000 });
    const timed = await snapshot();
    report('timings', timed);
    assert.ok(timed.focused && timed.foreground && timed.sameDocument && timed.confirms === 0 && timed.review.enabled > 0);
    stage = 'dismiss';
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    const same = await draft();
    report('dismissed', { same, confirms: (await snapshot()).confirms });
    assert.ok(same && timed.all && timed.preview.length && timed.preview.every((q) => q.status === 200));
  } finally {
    permissions = false;
    if (await dialog.isVisible()) {
      report(
        'review state',
        await dialog.evaluate((d) => ({
          statement: !!d.querySelector('.statement'),
          facts: !!d.querySelector('.facts'),
          opening: !!d.querySelector('[data-opening]'),
          checking: /Checking/.test(d.textContent),
          stop: /56,?000/.test(d.textContent),
          protected: /Auto.sell/i.test(d.textContent),
          enabled: !!d.querySelector('.confirmFoot button[data-opening]:enabled'),
        })),
      );
      await page.keyboard.press('Escape');
    }
    const last = await snapshot().catch(() => null);
    report('final', last);
    await safety();
    assert.ok(last?.confirms === 0);
  }
}

try {
  assert.ok(process.platform === 'win32' && path.basename(process.env.WINDOWS_BRAVE).toLowerCase() === 'brave.exe');
  const { customerUrl, venueUrl, outboxPath } = JSON.parse(
    fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'),
  );
  assert.ok(local(customerUrl) && local(venueUrl));
  const { venue } = await (await fetch(venueUrl + '/venue', { redirect: 'error' })).json();
  assert.ok(venue.practice && venue.proofLevel === 'simulator');
  await withLine(async () => {
    stage = 'headed launch';
    const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'desk-profile-'));
    context = await chromium.launchPersistentContext(dir, {
      executablePath: process.env.WINDOWS_BRAVE,
      viewport: { width: 5120, height: 1440 },
      screen: { width: 5120, height: 1545 },
      deviceScaleFactor: 1,
      headless: false,
      ignoreDefaultArgs: true,
      args: ['--remote-debugging-pipe', '--user-data-dir=' + dir, '--no-first-run', '--no-default-browser-check', 'about:blank'],
    });
    await context.route('**/*', (route) => {
      const req = route.request();
      if (!local(req.url())) return route.abort();
      const pathname = new URL(req.url()).pathname;
      if (req.method() === 'POST' && /\/venue\/(submit|prepare|session\/start)$/.test(pathname)) {
        const posting = pathname.endsWith('/submit');
        if (!permissions) {
          if (posting) submits++;
          blocked++;
          return route.abort();
        }
        if (posting && ++permissionPosts > 3) {
          blocked++;
          return route.abort();
        }
      }
      return route.continue();
    });
    stage = 'synthetic signup';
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
      (page, ask) => measure(page, ask, customerUrl),
      context,
    );
  });
  report('passed', true);
} catch (e) {
  report('incomplete', {
    stage,
    timeout: e.name === 'TimeoutError',
    line: e.stack?.match(/brave-pro-review\.mjs:(\d+)/)?.[1],
    submits,
    blocked,
    errors,
  });
  process.exitCode = 1;
} finally {
  await context?.close().catch(() => {});
}
