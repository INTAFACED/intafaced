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
const report = (...args) => console.log('[entry-test]', ...args);
const failures = [];
const trace = (e) => [
  e.name,
  e.stack
    ?.split('\n')
    .find((x) => /brave-entry\.mjs:/.test(x))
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
import { runStep, waitWhileBusy, findControl } from './tape-steps.mjs';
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
async function fresh(test, fn) {
  let ctx, page;
  try {
    ctx = await launch(profile);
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
async function scan(page, test, delay = 0) {
  const button = page.locator('#root .topbar button[aria-label=Scan]').first();
  await button.waitFor();
  if (delay) await wait(delay);
  const before = Date.now();
  await button.click();
  const active = await page
    .waitForFunction(() => document.querySelector('.topbar .active')?.ariaLabel === 'Scan', null, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  const elapsed = Date.now() - before;
  const metrics = await page.evaluate(() => ({
    events: window.eventsAt,
    visible: document.visibilityState,
    focused: document.hasFocus(),
    brave: !!navigator.brave,
    overflow: document.documentElement.scrollWidth - innerWidth,
    filmRef: document.referrer.includes('/film/'),
    tour: !!document.querySelector('.ar:not(.leaves)'),
  }));
  report(test, JSON.stringify({ ...metrics, active, elapsed }));
  assert.ok(metrics.brave && metrics.visible === 'visible' && metrics.focused && !metrics.tour && metrics.overflow <= 0);
  assert.ok(
    active && metrics.events.click?.trusted && !metrics.events.click.prevented && (await button.getAttribute('aria-pressed')) === 'true',
  );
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
for (const full of [false, true])
  await fresh(full ? 'full' : 'skip', async (page) => {
    await onboard(page, full);
    await scan(page, full ? 'full' : 'skip');
  });
for (const [test, mode, delay] of [
  ['direct-pro', 'link', 0],
  ['clean-pro', 'reload', 0],
  ['film-referrer', 'film', 0],
  ['direct-pro+500', 'link', 500],
  ['film-referrer+500', 'film', 500],
]) {
  await fresh(test, async (page) => {
    await page.goto(pro, { waitUntil: 'domcontentloaded', ...(mode === 'film' ? { referer: customerUrl + '/film/try/' } : {}) });
    if (mode === 'reload') {
      await page.locator('#root .topbar button[aria-label=Scan]').first().waitFor();
      assert.equal(new URL(page.url()).search, '');
      await page.reload({ waitUntil: 'domcontentloaded' });
    }
    await scan(page, test, delay);
  });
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
    for (const step of tape.steps.slice(0, 10)) {
      await waitWhileBusy(page);
      if (step.step === 10) assert.ok(await page.locator('input:focus').evaluate((input) => input.value === 'long BTC risk $25 stop 2%'));
      const findings = await runStep(page, step, { mail, credential, locale: tape.profile.locale });
      report('104 step', step.step, 'differences', findings.length);
      assert.equal(findings.length, 0);
      await wait(STEP_PAUSE_MS);
      if (step.step === 7) {
        const inspect = async () =>
          page.evaluate(() => ({
            path: location.pathname,
            desk: !!document.querySelector('#root .topbar'),
            controls: ['Bitcoin', 'Try an idea', 'See it', 'Short', 'BTC', 'SOL'].filter((label) =>
              Array.from(document.querySelectorAll('button,a,[role=button]')).some(
                (b) => b.offsetWidth && (b.textContent.trim() === label || b.ariaLabel === label),
              ),
            ),
          }));
        report('after sign in', JSON.stringify(await inspect()));
        const home = await page.context().newPage();
        try {
          await home.goto(customerUrl + '/home', { waitUntil: 'domcontentloaded' });
          await home.locator('.ft-risk h2').waitFor();
          const labels = ['Bitcoin', 'Try an idea', 'See it', 'Short', 'BTC', 'SOL'];
          const found = [];
          for (const name of labels) if (await findControl(home, name)) found.push(name);
          report('same account on /home', JSON.stringify(found));
          assert.deepEqual(found, labels);
        } catch (err) {
          report('Home comparison failed', ...trace(err));
          failures.push('Home comparison');
        } finally {
          await home.close();
        }
        for (const trial of [1, 2, 3]) {
          const link = await page.context().newPage();
          try {
            await link.bringToFront();
            await link.goto(pro, { waitUntil: 'domcontentloaded' });
            await scan(link, 'signed-in Pro ' + trial);
          } catch (err) {
            report('signed-in Pro failed', trial, ...trace(err));
            failures.push('signed-in Pro ' + trial);
          } finally {
            await link.close();
          }
        }
        for (const id of [93, 95, 96, 97, 101, 102, 103]) {
          const old = readTape(id);
          const other = await page.context().newPage();
          try {
            await other.goto(page.url(), { waitUntil: 'domcontentloaded' });
            await wait(3000);
            for (const s of old.steps.slice(5, [93, 101, 102].includes(id) ? 6 : 7)) {
              assert.ok(s.action === 'click_text' && ['Bitcoin', 'Short', 'BTC', 'SOL', 'Try an idea', 'See it'].includes(s.text));
              try {
                await runStep(other, s, { locale: old.profile.locale });
                report(id, s.step, s.text, 'found');
              } catch (err) {
                report(id, s.step, s.text, 'failed', err.blames, err.name);
                failures.push('s' + id);
                break;
              }
            }
          } finally {
            await other.close();
          }
        }
        await page.bringToFront();
      }
    }
    const allow = page.getByRole('button', { name: /^Allow trading/ });
    await allow.waitFor();
    report(
      '104 before step 11',
      JSON.stringify({
        desk: await page.locator('dialog.review[open]').isVisible(),
        focus: await allow.evaluate((el) => document.activeElement === el),
      }),
    );
    assert.ok(await allow.evaluate((el) => document.activeElement === el));
    const history = await exchangeQuery(venueUrl, '/order-history', registration.wallet.address);
    assert.equal(history.value.length, 0);
    report('order count', history.value.length);
  });
report('blocked submits', blocked, 'failed', JSON.stringify(failures));
assert.equal(blocked, 0);
assert.equal(failures.length, 0);
