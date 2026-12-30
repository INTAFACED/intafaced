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
    .find((x) => /brave-return-input\.mjs:/.test(x))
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

const profile = { width: Number(process.argv[2]), height: Number(process.argv[2]) === 1366 ? 663 : 1440, deviceScaleFactor: 1 };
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
const selector = 'form.orderForm [data-label="How much can you lose?"] input:enabled';
async function observe(page) {
  await page.addInitScript((selector) => {
    const t = (window.backStats = {});
    const ms = () => Math.round(performance.now());
    const on = () => document.querySelector('.topbar .active')?.ariaLabel;
    const inspect = () => {
      if (t.ready || ms() - t.back > 20000) return;
      const input = [...document.querySelectorAll(selector)].find((el) => el.offsetWidth && !el.closest('[inert],[hidden],[data-waits]'));
      if (input) {
        const r = input.getBoundingClientRect();
        if (document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === input) t.ready = ms();
      }
      if (!t.ready) requestAnimationFrame(inspect);
    };
    new MutationObserver(() => {
      if (!t.first && on() === 'Pro desk') t.first = ms();
      if (t.scan && !t.selected && on() === 'Scan') t.selected = ms();
      if (t.back && !t.active && on() === 'Pro desk') {
        t.active = ms();
        requestAnimationFrame(() => {
          inspect();
          requestAnimationFrame(() => {
            t.painted = ms();
          });
        });
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
    window.addEventListener(
      'pointerdown',
      (e) => {
        const name = e.target.closest?.('.topbar button')?.ariaLabel;
        if (name === 'Scan') {
          t.scan = Math.round(e.timeStamp);
          t.trusted = e.isTrusted;
        }
        if (name === 'Pro desk' && t.selected) {
          t.back = Math.round(e.timeStamp);
          t.received = ms();
          t.trusted = t.trusted && e.isTrusted;
          t.busy = document.querySelectorAll('.box:has(.pending)').length;
          setTimeout(() => {
            t.prevented = e.defaultPrevented;
          }, 0);
        }
        if (t.back && e.target.matches(selector)) t.inputDown = Math.round(e.timeStamp);
      },
      true,
    );
    window.addEventListener(
      'focusin',
      (e) => {
        if (t.back && e.target.matches(selector)) t.focus = ms();
      },
      true,
    );
    window.addEventListener(
      'input',
      (e) => {
        if (t.back && e.target.matches(selector)) t.typed ??= ms();
      },
      true,
    );
    window.addEventListener(
      'keydown',
      (e) => {
        if (t.back && e.ctrlKey && e.key.toLowerCase() === 'k') t.keys = Math.round(e.timeStamp);
      },
      true,
    );
    window.addEventListener(
      'focusin',
      (e) => {
        if (t.keys && e.target.matches('.cmdPanel input')) t.search = ms();
      },
      true,
    );
  }, selector);
}
async function walk(page, mode) {
  const active = (name) => page.locator('.topbar button[aria-label="' + name + '"][aria-pressed=true]:visible').first();
  const button = (name) => page.locator('.topbar button[aria-label="' + name + '"]:visible').first();
  const point = async (name) => {
    const hit = await page.waitForFunction((name) => {
      const b = document.querySelector('.topbar button[aria-label="' + name + '"]');
      if (!b || b.disabled || !document.querySelector('.topbar .active') || document.querySelector('dialog[open]')) return false;
      const r = b.getBoundingClientRect(),
        x = r.x + r.width / 2,
        y = r.y + r.height / 2;
      return x > 0 && y > 0 && y < 115 && b.contains(document.elementFromPoint(x, y)) ? [x, y] : false;
    }, name);
    await page.mouse.click(...(await hit.jsonValue()));
  };
  await observe(page);
  await page.goto(pro, { waitUntil: 'commit' });
  if (mode === 'locator') {
    await active('Pro desk').waitFor();
    await button('Scan').click();
  } else await point('Scan');
  await active('Scan').waitFor();
  const start = Date.now();
  if (mode === 'point') await point('Pro desk');
  else await button('Pro desk').click();
  await active('Pro desk').waitFor();
  const end = Date.now();
  const available = await page.evaluate(
    (selector) => ({
      loss: !!document.querySelector(selector),
      size: !!document.querySelector('form.orderForm [data-label="Size"] input'),
      orders: document.querySelectorAll('form.orderForm').length,
    }),
    selector,
  );
  report('active', mode, end - start, JSON.stringify(available));
  if (mode === 'keys') {
    await page.keyboard.press('Control+k');
    await page.locator('dialog[open] .cmdPanel input[role=combobox]:focus').waitFor();
    report('keyboard', mode, JSON.stringify(await page.evaluate(() => window.backStats)));
    await page.keyboard.press('Escape');
    return;
  }
  const input = page.locator(selector + ':visible').first();
  await input.click({ timeout: 9000 });
  assert.ok(await input.evaluate((el) => document.activeElement === el));
  await page.keyboard.press('5');
  await page.waitForFunction(() => !!window.backStats.typed);
  assert.ok((await input.inputValue()).includes('5'));
  report('entered', mode, JSON.stringify(await page.evaluate(() => window.backStats)));
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Control+k');
  await page.locator('dialog[open] .cmdPanel input[role=combobox]:focus').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !!window.backStats.painted);
  const result = await page.evaluate(
    ({ start, end }) => ({
      ...window.backStats,
      start: Math.round(start - performance.timeOrigin),
      end: Math.round(end - performance.timeOrigin),
      total: end - start,
      width: innerWidth,
      height: innerHeight,
      brave: !!navigator.brave,
      visible: document.visibilityState,
      focused: document.hasFocus(),
    }),
    { start, end },
  );
  report('return', mode, JSON.stringify(result));
  assert.ok(
    result.trusted &&
      !result.prevented &&
      result.focused &&
      result.visible === 'visible' &&
      result.brave &&
      result.width === 5120 &&
      result.height === 1440,
  );
  assert.ok(result.ready && result.inputDown && result.focus && result.typed && result.keys && result.search);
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

    for (const mode of ['early', 'locator', 'point', 'keys']) {
      const tab = await page.context().newPage();
      try {
        await tab.bringToFront();
        tab.setDefaultTimeout(26000);
        await walk(tab, mode);
      } catch (e) {
        report('return failed', mode, ...trace(e), JSON.stringify(await tab.evaluate(() => window.backStats).catch(() => null)));
        failures.push(mode);
      } finally {
        await tab.close();
      }
    }
    const history = await exchangeQuery(venueUrl, '/order-history', registration.wallet.address);
    report('order count', history.value.length);
    assert.equal(history.value.length, 0);
  });
report('submits', blocked, 'failed', JSON.stringify(failures));
assert.equal(blocked, 0);
assert.equal(failures.length, 0);
