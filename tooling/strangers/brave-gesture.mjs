// Separate from the recorded walks. Each test uses a fresh local Windows profile with Brave's own browser defaults.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const { customerUrl, venueUrl } = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'));
assert.equal(process.platform, 'win32');
assert.ok(process.env.WINDOWS_BRAVE);
for (const url of [customerUrl, venueUrl]) assert.ok(['localhost', '127.0.0.1'].includes(new URL(url).hostname));
const pro = customerUrl + '/trade/futures?from=film&layout=pro&place=positions';
const report = (...args) => console.log('[entry-test]', ...args);
const failures = [];
const trace = (e) => [
  e.name,
  e.stack
    ?.split('\n')
    .find((x) => /brave-gesture\.mjs:/.test(x))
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
// Keep the normal HTTP cache. No accounts, forms, or permissions are involved.
for (const width of [1366, 5120]) {
  const ctx = await launch({ width, height: width === 1366 ? 663 : 1335, deviceScaleFactor: 1 });
  try {
    const page = await ctx.newPage();
    await page.bringToFront();
    page.setDefaultTimeout(15000);
    await ctx.addInitScript(() => {
      const t = (window.eventsAt = {});
      new MutationObserver((records) => {
        if (t.shown === undefined && document.querySelector('#root .topbar button[aria-label=Scan]'))
          t.shown = Math.round(performance.now());
        for (const r of records) for (const node of r.removedNodes) if (node.id === 'film-held') t.release = Math.round(performance.now());
      }).observe(document, { subtree: true, childList: true });
      for (const type of ['pointerdown', 'click'])
        window.addEventListener(
          type,
          (e) => {
            if (e.target.closest?.('.topbar button')?.ariaLabel !== 'Scan') return;
            const event = (t[type] = { ms: Math.round(e.timeStamp), trusted: e.isTrusted });
            setTimeout(() => {
              event.prevented = e.defaultPrevented;
            }, 0);
          },
          true,
        );
    });
    let early = 0,
      guarded = 0;
    for (const mode of ['cold', 'reload', 'direct', 'direct', 'direct', 'point', 'point', 'film', 'film', 'film+500']) {
      try {
        const film = mode.startsWith('film');
        if (mode === 'reload') await page.reload({ waitUntil: 'domcontentloaded' });
        else await page.goto(pro, { waitUntil: 'domcontentloaded', ...(film ? { referer: customerUrl + '/film/try/' } : {}) });
        const scan = page.locator('#root .topbar button[aria-label=Scan]').first();
        const start = Date.now();
        if (mode === 'point' || mode === 'film') {
          const hit = await page.waitForFunction(() => {
            const b = document.querySelector('#root .topbar button[aria-label=Scan]');
            if (!b || b.disabled || document.getElementById('desk-frame') || !window.eventsAt.release) return false;
            const { x, y, width, height } = b.getBoundingClientRect(),
              center = [x + width / 2, y + height / 2];
            return b.contains(document.elementFromPoint(...center)) ? center : false;
          });
          await page.mouse.click(...(await hit.jsonValue()));
        } else {
          await scan.waitFor();
          if (mode === 'film+500') await wait(500);
          await scan.click();
        }
        const active = await page
          .waitForFunction(() => document.querySelector('.topbar .active')?.ariaLabel === 'Scan', null, { timeout: 5000 })
          .then(
            () => true,
            () => false,
          );
        const ms = Date.now() - start;
        const m = await page.evaluate(() => ({
          events: window.eventsAt,
          keys: [...new URLSearchParams(location.search).keys()],
          focused: document.hasFocus(),
          visible: document.visibilityState,
          brave: !!navigator.brave,
          film: document.referrer.includes('/film/'),
          overflow: document.documentElement.scrollWidth - innerWidth,
        }));
        const delta = m.events.pointerdown?.ms - m.events.release;
        report(width, mode, JSON.stringify({ ...m, active, ms, delta }));
        assert.ok(
          m.events.click?.trusted && m.events.pointerdown?.trusted && m.brave && m.focused && m.visible === 'visible' && m.overflow <= 0,
        );
        assert.equal(m.film, film);
        assert.ok(m.keys.every((key) => key === 'symbol'));
        if (mode === 'film' && delta >= 0 && delta < 395) {
          assert.ok(m.events.pointerdown.prevented && m.events.click.prevented && !active);
          guarded++;
          continue;
        }
        if (!film && delta >= 0 && delta < 395) early++;
        assert.ok(active && !m.events.click.prevented && (await scan.getAttribute('aria-pressed')) === 'true');
      } catch (err) {
        failures.push([width, mode]);
        report(width, mode, 'failed', ...trace(err));
      }
    }
    report(width, 'early direct', early, 'protected film', guarded);
    if (!early || !guarded) failures.push([width, 'missing early sample']);
  } finally {
    await ctx.close();
  }
}
const tour = (page) => page.getByRole('dialog', { name: 'A short look around' });
async function onboard(page, full) {
  await page.goto(customerUrl + '/', { waitUntil: 'domcontentloaded' });
  const dialog = tour(page);
  await dialog.waitFor();
  const press = (name) => dialog.locator('section:not([inert])').getByRole('button', { name, exact: true }).click();
  if (full) {
    await press('Get started');
    for (let n = 2; n <= 6; n++) {
      await dialog.getByRole('img', { name: 'Page ' + n + ' of 6' }).waitFor();
      await wait(1450);
      report('onboarding page', n);
      await press(n === 6 ? 'Open my desk' : 'Continue');
    }
  } else await press('Skip');
  await dialog.waitFor({ state: 'hidden' });
}
// A regular laptop pins Trading and Chart focus. Before a workspace is selected, Scan is in the Desks list.
for (const full of [false, true]) {
  const ctx = await launch({ width: 1366, height: 663, deviceScaleFactor: 1 });
  try {
    const page = await ctx.newPage();
    await page.bringToFront();
    page.setDefaultTimeout(15000);
    await onboard(page, full);
    const start = Date.now();
    const bar = page.locator('#root .topbar');
    const direct = await bar.locator('[aria-label=Scan]').isVisible();
    await bar.locator('[data-desks]').click();
    const row = page.locator('.deskRow button').filter({ has: page.getByText('Scan', { exact: true }) });
    await row.waitFor();
    const menuMs = Date.now() - start;
    await row.click();
    await bar.locator('button[aria-label=Scan][aria-pressed=true]').waitFor();
    report('laptop', full ? 'full' : 'skip', JSON.stringify({ direct, menuMs, scanMs: Date.now() - start - menuMs, active: true }));
  } catch (err) {
    report('laptop', full ? 'full' : 'skip', 'failed', ...trace(err));
    failures.push(['laptop', full]);
  } finally {
    await ctx.close();
  }
}
report('failed', JSON.stringify(failures));
assert.equal(failures.length, 0);
