// Separate from the recorded walks. Each test uses a fresh local Windows profile with Brave's own browser defaults.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseMoneyUnits } from './money-units.mjs';

const { customerUrl, venueUrl, outboxPath } = JSON.parse(
  fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'),
);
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
    .find((x) => /brave-home\.mjs:/.test(x))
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
import { runStep, waitWhileBusy } from './tape-steps.mjs';
import { STEP_PAUSE_MS, OPENING_PAUSE_MS } from './walk-clock.mjs';
const waitMs = wait;
function readOutboxCode(outboxPath, email, previous = null) {
  if (!fs.existsSync(outboxPath)) return null;
  const lines = fs.readFileSync(outboxPath, 'utf8').split('\n').reverse();
  for (const line of lines) {
    if (!line.includes(email)) continue;
    try {
      const parsed = JSON.parse(line);
      const text = `${parsed.subject ?? ''} ${parsed.text ?? ''} ${parsed.html ?? ''} ${parsed.code ?? ''}`;
      const match = /\b(\d{6})\b/.exec(text);
      if (match && match[1] !== previous) return match[1];
    } catch {
      const match = /\b(\d{6})\b/.exec(line);
      if (match && match[1] !== previous) return match[1];
    }
  }
  return null;
}

async function waitForOutboxCode(outboxPath, email, previous = null, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const code = readOutboxCode(outboxPath, email, previous);
    if (code) return code;
    await waitMs(400);
  }
  return null;
}

async function exchangeQuery(venueUrl, endpoint, owner = null) {
  const ask = async (urlPath, body) => {
    const res = await fetch(`${venueUrl}${urlPath}`, {
      ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`exchange ${urlPath} HTTP ${res.status}`);
    return res.json();
  };
  if (!owner) return ask(endpoint);
  const info = await ask('/venue');
  const venueId = info?.venue?.id;
  const reply = await ask(endpoint, { account: { venueId, owner: String(owner).toLowerCase(), subAccount: null } });
  return { venueId, value: reply?.value };
}

async function preCreateLocalAccount(browser, customerUrl, venueUrl, outboxPath, profile, who) {
  const ctx = await browser.newContext({
    viewport: { width: profile.width, height: profile.height },
    deviceScaleFactor: profile.deviceScaleFactor,
    locale: profile.locale,
  });
  const page = await ctx.newPage();
  let wallet = null;
  page.on('response', async (res) => {
    if (/embeddedWallet\.(?:status|create)(?:\?|$)/.test(res.url()) && res.ok()) {
      const parsed = await res.json().catch(() => null);
      const w = (Array.isArray(parsed) ? parsed[0] : parsed)?.result?.data?.wallet;
      if (w?.address) wallet = { address: w.address, id: String(w.providerWalletId ?? '') };
    }
  });
  try {
    await page.goto(`${customerUrl}/register`);
    await page.getByLabel('Email', { exact: true }).fill(who.email);
    await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
    const code = await waitForOutboxCode(outboxPath, who.email);
    if (!code) throw new Error('local signup code never appeared in outbox');
    await page.getByLabel('The 6 digits', { exact: true }).fill(code);
    await page.getByLabel('Full name, as on your papers', { exact: true }).fill(who.fullName);
    await page.getByLabel('Born: day month year', { exact: true }).fill(who.dob);
    await page.getByLabel('Nationality', { exact: true }).selectOption('DE');
    await page.getByLabel('Country you live in', { exact: true }).selectOption('DE');
    await page.getByRole('radio', { name: 'No', exact: true }).check();
    await page.getByLabel('Choose a password', { exact: true }).fill(who.password);
    await page.getByRole('button', { name: 'Open my account', exact: true }).click();
    await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45_000 });
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && !wallet) await waitMs(500);
    if (wallet) {
      while (Date.now() < deadline) {
        const bal = await exchangeQuery(venueUrl, '/balances', wallet.address).catch(() => null);
        const usdc = Array.isArray(bal?.value) ? bal.value.find((b) => String(b?.asset ?? '').startsWith('USDC')) : null;
        if (usdc && (parseMoneyUnits(String(usdc.free)) ?? 0n) > 0n) break;
        await waitMs(500);
      }
    }
    return { wallet, code };
  } finally {
    await ctx.close().catch(() => {});
  }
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

const tour = (page) => page.getByRole('dialog', { name: 'A short look around' });
async function instrument(page) {
  await page.addInitScript(() => {
    const ms = () => Math.round(performance.now());
    const t = (window.stamps = {});
    window.frames = [];
    window.slow = [];
    const scan = () => document.querySelector('#root .topbar button[aria-label=Scan]');
    const rows = () => document.querySelector('.scanner tr[data-market]');
    const mark = new MutationObserver(() => {
      const b = scan();
      if (!b) return;
      t.shown ??= ms();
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
        frames: window.frames.slice(0, 10),
        brave: !!navigator.brave,
        focus: document.hasFocus(),
        visible: document.visibilityState,
      };
    },
    { start, end },
  );
  report('scan', method, JSON.stringify({ navToStart: start - nav, originalMs: end - start, activated, data, ...m }));
  assert.ok(activated && data && m.trusted && !m.prevented && m.focus && m.visible === 'visible' && m.brave && m.rowsNow > 0);
}
for (const method of ['auto', 'auto', 'auto', 'point', 'point', 'point']) {
  await fresh(
    'scan ' + method,
    async (page) => {
      await instrument(page);
      await scan(page, method);
      if (method === 'auto') await scan(page, 'warm');
    },
    true,
  );
}
async function home(page, source) {
  const box = page.locator('.glass .ft-risk').filter({ has: page.getByLabel('Risk in dollars', { exact: true }) });
  const risk = box.getByLabel('Risk in dollars', { exact: true });
  const back = page.getByRole('button', { name: 'Open the desk', exact: true });
  const now = Date.now();
  await risk.waitFor();
  const usable = Date.now() - now;
  const css = await box.evaluate((el) => {
    const title = el.querySelector('h2');
    let owner = el.parentElement;
    while (owner && getComputedStyle(owner).containerType === 'normal') owner = owner.parentElement;
    return {
      width: innerWidth,
      heading: title?.textContent === 'Try an idea',
      display: title && getComputedStyle(title).display,
      container: owner?.clientWidth,
      overflow: document.documentElement.scrollWidth - innerWidth,
      home: location.pathname === '/home',
    };
  });
  report('home', source, JSON.stringify({ ...css, usable, back: await back.isVisible(), editable: await risk.isEditable() }));
  assert.ok(css.home && css.heading && css.overflow <= 0 && (await risk.isEditable()) && (await back.isVisible()));
  if (source === 'direct') {
    try {
      await page.locator('.ft-risk h2').waitFor({ timeout: 15000 });
      report('legacy title visible');
    } catch (e) {
      report('legacy title failed', ...trace(e));
      failures.push('legacy title');
    }
  }
  const sol = box.getByRole('button', { name: 'SOL', exact: true });
  await sol.click();
  await box.locator('.ft-price b').filter({ hasText: /^SOL$/ }).waitFor();
  assert.equal(await sol.getAttribute('aria-pressed'), 'true');
  await risk.fill('25');
  assert.equal(await risk.inputValue(), '25');
  await box.locator('.ft-query').click({ trial: true });
  report('controls', source, 'SOL selected, risk entered and See it actionable');
  const at = Date.now();
  await back.click();
  await page.locator('#root .topbar button[data-goes=home]').first().waitFor();
  await page.waitForFunction(() => location.pathname === '/trade/futures' && document.querySelector('.plot canvas')?.width > 0);
  report('desk return', source, Date.now() - at);
}
const readTape = (id) => {
  const folder = 'tooling/strangers/tapes';
  return JSON.parse(
    fs.readFileSync(
      path.join(
        folder,
        fs.readdirSync(folder).find((f) => f.startsWith('s' + String(id).padStart(3, '0') + '-')),
      ),
      'utf8',
    ),
  );
};
const who = {
  email: 'test-' + randomBytes(8).toString('hex') + '@local-test.invalid',
  password: 'TEST-' + randomBytes(12).toString('base64url') + '-9a',
  fullName: 'TEST Windows Desk',
  dob: '14061992',
};
let registration;
await fresh('register', async (page) => {
  registration = await preCreateLocalAccount({ newContext: async () => page.context() }, customerUrl, venueUrl, outboxPath, profile, who);
  assert.ok(registration.wallet);
});
if (registration?.wallet)
  await fresh('prefix', async (page) => {
    const tape = readTape(104);
    const mail = () => waitForOutboxCode(outboxPath, who.email, registration.code);
    const credential = (key) => (key === 'email' ? who.email : key === 'mail_code' ? mail() : null);
    await page.goto(customerUrl + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await wait(OPENING_PAUSE_MS);
    report('fresh root tour', await tour(page).isVisible());
    if (await tour(page).isVisible()) {
      await tour(page).locator('section:not([inert])').getByRole('button', { name: 'Skip', exact: true }).click();
      await page.locator('.ar').waitFor({ state: 'detached' });
      report('separate Skip before historical steps');
    }
    for (const step of tape.steps.slice(0, 7)) {
      await waitWhileBusy(page);
      const findings = await runStep(page, step, { mail, credential, locale: tape.profile.locale });
      report('104 step', step.step, 'differences', findings.length);
      assert.equal(findings.length, 0);
      await wait(STEP_PAUSE_MS);
    }
    for (const source of ['ordinary', 'pro', 'direct']) {
      try {
        if (source === 'direct') await page.goto(customerUrl + '/home', { waitUntil: 'domcontentloaded' });
        else {
          if (source === 'pro') await page.goto(pro, { waitUntil: 'domcontentloaded' });
          const button = page.locator('#root .topbar button[data-goes=home]').first();
          await button.waitFor();
          const t = Date.now();
          await button.click();
          report('desk to home click', source, Date.now() - t);
        }
        await home(page, source);
      } catch (e) {
        report('walk failed', source, ...trace(e));
        failures.push(source);
      }
    }
    const history = await exchangeQuery(venueUrl, '/order-history', registration.wallet.address);
    report('order count', history.value.length);
    assert.equal(history.value.length, 0);
  });
report('submits', blocked, 'failed', JSON.stringify(failures));
assert.equal(blocked, 0);
assert.equal(failures.length, 0);
