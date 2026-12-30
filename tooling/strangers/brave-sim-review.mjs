// Separate from the recorded walks. Each test uses a fresh local Windows profile with Brave's own browser defaults.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseMoneyUnits } from './money-units.mjs';

import { STACK_PORTS, TEST_CHAIN_ID } from '../scripts/local-test-facts.mjs';
const { customerUrl, venueUrl, outboxPath, chainRpcUrl } = JSON.parse(
  fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'),
);
assert.equal(process.platform, 'win32');
assert.ok(process.env.WINDOWS_BRAVE);
for (const url of [customerUrl, venueUrl]) assert.ok(['localhost', '127.0.0.1'].includes(new URL(url).hostname));
const pro = customerUrl + '/trade/futures?from=film&layout=pro&place=positions';
const report = (...args) => console.log('[desk-test]', ...args);
const failures = [];
async function simulator() {
  assert.equal(process.env.LOCAL_STACK_USER_VENUE, 'practice-test');
  assert.equal(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET, 'test');
  assert.equal(process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY, 'off');
  assert.notEqual(process.env.LOCAL_STACK_LIVE_TEST_NETWORK, 'on');
  assert.equal(customerUrl, 'http://localhost:' + STACK_PORTS.customer);
  assert.equal(venueUrl, 'http://127.0.0.1:' + STACK_PORTS['test-venue']);
  if (chainRpcUrl) assert.ok(['127.0.0.1', 'localhost'].includes(new URL(chainRpcUrl).hostname));
  const read = async (url) => {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
    assert.ok(r.ok);
    return r.json();
  };
  const health = await read(venueUrl + '/health');
  const details = await read(venueUrl + '/venue');
  const wallet = await read('http://127.0.0.1:' + STACK_PORTS['test-wallet-provider'] + '/health');
  assert.ok(health.ok && health.label === 'TEST' && health.source.kind === 'practice' && health.chainId === TEST_CHAIN_ID);
  assert.ok(
    details.label === 'TEST' &&
      details.venue.practice === true &&
      details.venue.proofLevel === 'simulator' &&
      details.venue.id === health.venue,
  );
  assert.ok(wallet.ok && wallet.label === 'TEST');
  report('local practice-test, simulated venue, TEST wallet, synthetic markets');
}
await simulator();
const trace = (e) => [
  e.name,
  e.stack
    ?.split('\n')
    .find((x) => /brave-sim-review\.mjs:/.test(x))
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
    if (!res.ok) {
      report('exchange query failed', urlPath, res.status);
      throw new Error('local exchange read failed');
    }
    return res.json();
  };
  if (!owner) return ask(endpoint, {});
  const info = await ask('/venue');
  const venueId = info?.venue?.id;
  const reply = await ask(endpoint, {
    ...(endpoint === '/fills' ? { since: new Date(0).toISOString() } : {}),
    account: { venueId, owner: String(owner).toLowerCase(), subAccount: null },
  });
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
let setup = false;
let sessions = 0,
  fees = 0,
  approvals = 0;
async function fresh(test, fn) {
  let ctx, page;
  try {
    ctx = await launch(profile);
    await ctx.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
      const refuse = () => {
        blocked++;
        return route.abort();
      };
      // A newly registered TEST trader needs the simulated tab permission and may be asked about its fee.
      // Never prepare an order. A setup submit is possible only while a recognized prompt is being answered.
      if (url.pathname.endsWith('/venue/session/start') || url.pathname.endsWith('/venue/prepare')) {
        if (!setup || request.method() !== 'POST') return refuse();
        const body = request.postDataJSON();
        if (body?.owner?.toLowerCase() !== registration.wallet.address.toLowerCase()) return refuse();
        if (url.pathname.endsWith('/venue/session/start') && !sessions) sessions++;
        else if (url.pathname.endsWith('/venue/prepare') && body.intent?.kind === 'approve_builder_fee' && !fees) fees++;
        else return refuse();
      }
      if (url.pathname.endsWith('/venue/submit')) {
        if (!setup || approvals >= sessions + fees) return refuse();
        approvals++;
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
        ?.evaluate(() => ({ tour: !!document.querySelector('.ar'), desk: location.pathname === '/trade/futures' }))
        .then(JSON.stringify)
        .catch(() => null),
    );
    failures.push(test);
  } finally {
    await ctx?.close();
  }
}

const tour = (page) => page.getByRole('dialog', { name: 'A short look around' });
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
    const account = registration.wallet.address;
    const state = async () =>
      Promise.all(
        ['/balances', '/order-history', '/positions', '/open-orders', '/fills'].map(
          async (url) => (await exchangeQuery(venueUrl, url, account)).value,
        ),
      );
    const before = await state();
    const free = parseMoneyUnits(before[0].find((x) => x.asset === 'USDC').free);
    assert.ok(free === parseMoneyUnits('10000') && before.slice(1).every((rows) => rows.length === 0));
    const key = (k) => page.keyboard.press(k);
    const cmd = page.getByRole('dialog', { name: 'Search', exact: true }),
      field = cmd.getByRole('combobox');
    const ticket = page.locator('.ticket[data-market="ETH-PERP"] form.orderForm:visible');
    const button = (name) => ticket.getByRole('button', { name, exact: true });
    const size = ticket.locator('[data-label="Size"] input');
    const unit = ticket.getByRole('combobox', { name: 'Size in' });
    const text = async (el) => (await el.innerText()).replace(/\s+/g, ' ').trim();

    const action = ticket.locator('.orderAction .cta:visible');
    const check = async (label, fn) => {
      try {
        await fn();
        report('pass', label);
      } catch (e) {
        report(
          'FAIL',
          label,
          ...trace(e),
          JSON.stringify(
            await page.evaluate(() => ({
              tickets: [...document.querySelectorAll('form.orderForm')]
                .filter((el) => el.offsetWidth)
                .map((el) => el.closest('.ticket').dataset.market),
              study: document.querySelector('.fits .fitHow')?.textContent,
              preview: document.querySelectorAll('.chartPreview').length,
              permission: /Allow trading/i.test(document.querySelector('.orderAction .cta')?.textContent),
              search: !!document.querySelector('dialog[open] .cmdPanel'),
              focus: document.activeElement?.getAttribute('role'),
              line: !!document.querySelector('.k-row[data-is=line]'),
              dialogs: document.querySelectorAll('dialog[open]').length,
              timing: window.t,
            })),
          ),
        );
        failures.push(label);
        if (await cmd.isVisible()) await key('Shift+Escape');
        else if (await page.locator('dialog[open]').count()) await key('Escape');
      }
    };
    await page.addInitScript(() => {
      const input = 'dialog[open] .cmdPanel input[role=combobox]';
      const now = () => Math.round(performance.now());
      window.t = {};
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.ctrlKey && e.key.toLowerCase() === 'k') window.t = { open: Math.round(e.timeStamp), trusted: e.isTrusted };
          if (e.target.matches(input) && e.key.length === 1 && !e.ctrlKey) window.t.key ??= Math.round(e.timeStamp);
        },
        true,
      );
      window.addEventListener(
        'focusin',
        (e) => {
          if (e.target.matches(input) && !e.target.disabled && !e.target.readOnly) {
            window.t.focus ??= now();
            window.t.lastFocus = now();
          }
        },
        true,
      );
      window.addEventListener(
        'input',
        (e) => {
          if (e.target.matches(input)) window.t.typed ??= now();
        },
        true,
      );
      window.addEventListener(
        'pointerdown',
        (e) => {
          if (e.target.closest('.k-row[data-is=line],.orderAction button[type=submit]')) {
            window.t = { review: Math.round(e.timeStamp), trusted: e.isTrusted };
            const watch = () => {
              const foot = [...document.querySelectorAll('dialog[open] .confirmFoot button[data-opening]')].find(
                (el) => el.offsetWidth && el.offsetHeight && el.querySelector('.direction'),
              );
              if (foot) {
                window.t.ready ??= now();
                return;
              }
              if (now() - window.t.review < 15000) requestAnimationFrame(watch);
            };
            requestAnimationFrame(watch);
          }
        },
        true,
      );
    });
    await page.goto(pro, { waitUntil: 'domcontentloaded' });
    await page.locator('.topbar button[aria-label="Pro desk"][aria-pressed=true]:visible').first().waitFor();
    await page.locator('form.orderForm:visible').first().waitFor();
    await page.goto(customerUrl + '/trade/futures?symbol=ETH-PERP', { waitUntil: 'domcontentloaded' });
    await ticket.waitFor();
    assert.equal(await page.locator('form.orderForm:visible').count(), 1);
    report(
      'browser',
      JSON.stringify(
        await page.evaluate(() => ({
          brave: !!navigator.brave,
          visible: document.visibilityState,
          focus: document.hasFocus(),
          width: innerWidth,
          height: innerHeight,
          pro: !!document.querySelector('.topbar button[aria-label="Pro desk"][aria-pressed=true]'),
        })),
      ),
    );
    async function open(label, query) {
      await key('Control+k');
      await page.locator('dialog[open] .cmdPanel input[role=combobox]:focus').waitFor();
      if (await field.inputValue()) await key('Control+a');
      await page.keyboard.type(query[0]);
      await page.waitForFunction(() => window.t.typed);
      assert.equal(await field.inputValue(), query[0]);
      const t = await page.evaluate(() => window.t);
      assert.ok(t.trusted && t.focus && t.focus <= t.typed);
      report(
        'input',
        label,
        'Ctrl-K to focus',
        t.focus - t.open,
        'to typed',
        t.typed - t.open,
        'key to input',
        t.typed - t.key,
        'last focus',
        t.lastFocus - t.open,
      );
      await page.keyboard.type(query.slice(1));
      assert.equal(await field.inputValue(), query);
    }
    const choose = async (kind) => {
      await unit.click();
      await ticket.locator('[role=option][data-unit="' + kind + '"]').click();
    };
    assert.ok(
      await page.evaluate(
        (width) =>
          !!navigator.brave &&
          document.hasFocus() &&
          document.visibilityState === 'visible' &&
          innerWidth === width &&
          !!document.querySelector('.topbar button[aria-label="Pro desk"][aria-pressed=true]'),
        profile.width,
      ),
    );
    await check('draft', async () => {
      await button('Buy / Long').click();
      await choose('quote');
      await page.locator('.marginFace:visible').first().click();
      const choices = page.locator('.marginChoices:visible');
      for (const name of ['Isolated', '5×']) await choices.getByRole('button', { name, exact: true }).click();
      await key('Escape');
      const face = await text(page.locator('.marginFace:visible').first());
      report('mode', face);
      assert.match(face, /5×/);
      assert.match(face, /isolated/i);
      const protect = ticket.locator('.toggles input[type=checkbox]').first();
      if (!(await protect.isVisible()) && (await button('Details').isVisible())) await button('Details').click();
      if (await protect.isChecked()) await protect.uncheck();
    });
    assert.equal(failures.length, 0);
    await button('market').click();
    await button('50%').click();
    assert.equal(parseMoneyUnits(await size.inputValue()), parseMoneyUnits('5000'));
    const reviewButton = ticket.locator('.orderAction button[type=submit]:enabled').filter({ hasText: /^Review/ });
    // Follow readyToTrade on this single runner-owned account. No wallet chooser, stop authorization or other action.
    const known = /^(?:Allow trading(?:, agree to the fee of \d+(?:\.\d+)?%)?|Agree to the fee of \d+(?:\.\d+)?%)(?: (?:↵|Enter))?$/;
    const prompts = ticket.locator('.orderAction button.cta[type=button]:enabled').filter({ hasText: known });
    const given = new Set();
    await simulator();
    try {
      for (let i = 0; i < 2; i++) {
        await reviewButton.or(prompts).first().waitFor({ timeout: 30000 });
        if (await reviewButton.isVisible()) break;
        const label = await text(action);
        assert.match(label, known);
        assert.ok(!given.has(label));
        given.add(label);
        assert.deepEqual(await state(), before);
        report('local TEST prompt', label);
        setup = true;
        await prompts.filter({ hasText: label }).click();
        await prompts.filter({ hasText: label }).waitFor({ state: 'hidden' });
      }
      await reviewButton.waitFor({ timeout: 30000 });
    } finally {
      setup = false;
      report('TEST setup only', JSON.stringify({ sessions, fees, approvals, blocked }));
    }
    assert.ok(sessions === 1 && sessions + fees === approvals && !blocked);
    assert.deepEqual(await state(), before);
    const response = await exchangeQuery(venueUrl, '/perpetual-prices');
    const marks = response.value ?? response;
    const mark = parseMoneyUnits(marks.find((x) => x.symbol === 'ETH-PERP').markPrice);
    let dismissed = 0;
    async function review(start, label, way, price) {
      await start.click();
      const end = page
        .locator('dialog[open] .confirmFoot button:visible')
        .filter({ hasText: /^Confirm / })
        .first();
      await end.waitFor({ timeout: 20000 });
      // Read the complete review at once. The rendered label includes a separate flex item for direction.
      const { t, statement, confirm, direction, facts } = await end.evaluate((el) => {
        const dialog = el.closest('dialog');
        const normalized = (node) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
        return {
          t: { ...window.t, observed: Math.round(performance.now()) },
          statement: normalized(dialog.querySelector('p.statement')),
          confirm: normalized(el),
          direction: normalized(el.querySelector('.direction')),
          facts: [...dialog.querySelectorAll('.facts')].map((f) => f.innerText),
        };
      });
      const match = /(Buy|Sell) ([\d.,]+) ETH at (market|[\d,.]+ or better)/.exec(statement);
      report(
        'button',
        confirm.match(/Confirm\s+(buy|sell)\s+ETH/i)?.[0],
        'statement',
        statement.match(/(Buy|Sell) [\d,.]+ ETH[^a-zA-Z]*at [^.!?]{1,48}/)?.[0],
      );
      const fee = /\bFee\s*(\$[\d,.]+)/i.exec(facts.join(' '))?.[1];
      report(
        'review',
        label,
        match?.[0],
        direction,
        '5x isolated',
        statement.includes('5×') && /isolated/i.test(statement),
        'fee',
        fee,
        t.ready ? 'frame ms' : 'observed upper bound ms',
        (t.ready ?? t.observed) - t.review,
      );
      await key('Escape');
      await end.waitFor({ state: 'hidden' });
      if (await cmd.isVisible()) await key('Shift+Escape');
      await page.locator('dialog[open]').first().waitFor({ state: 'hidden' });
      assert.ok(await ticket.isVisible());
      assert.deepEqual(await state(), before);
      assert.equal(blocked, 0);
      dismissed++;
      report('dismissed', label, 'unchanged balance, no orders, positions or fills');
      assert.ok(match && t.trusted && statement.includes('5×') && /isolated/i.test(statement));
      assert.equal(match[1], way);
      assert.equal(direction.toLowerCase(), way.toLowerCase());
      assert.ok(confirm.toLowerCase().includes('confirm ' + way.toLowerCase() + ' eth'));
      const qty = parseMoneyUnits(match[2]);
      assert.ok(qty > 0n);
      if (price) {
        assert.equal(parseMoneyUnits(match[3].split(' ')[0]), parseMoneyUnits(price));
        // ETH quantity is rounded down to 0.0001 on the simulated market.
        const target = parseMoneyUnits('5000') * 10n ** 18n;
        assert.ok(qty * parseMoneyUnits(price) <= target && (qty + parseMoneyUnits('0.0001')) * parseMoneyUnits(price) > target);
      } else assert.equal(match[3], 'market');
      return qty;
    }
    for (const way of ['Buy', 'Sell']) {
      const long = way === 'Buy';
      const side = long ? 'long' : 'short';
      await button(long ? 'Buy / Long' : 'Sell / Short').click();
      for (const kind of ['market', 'limit']) {
        const label = side + ' ' + kind;
        const price = kind === 'limit' ? String((mark * (long ? 97n : 103n)) / 10n ** 20n) : null;
        let ticketQty;
        await check(label + ' ticket', async () => {
          await button(kind).click();
          if (price) {
            const box = ticket.locator('[data-label="Limit price"] input');
            await box.fill(price);
            await box.blur();
          }
          await button('50%').click();
          const amount = await size.inputValue();
          report('ticket', label, amount, await text(unit));
          assert.equal(await text(unit), 'USDC');
          assert.equal(parseMoneyUnits(amount) * 2n, free);
          assert.match(await text(ticket), /% of available USDC as order value/);
          ticketQty = await review(reviewButton, label + ' ticket', way, price);
        });
        await check(label + ' Search', async () => {
          await open(label, side + ' eth 50% 5x ' + (price ? 'at ' + price + ' ' : '') + 'no stop');
          const row = cmd.locator('.k-row[data-is=line]').first();
          await row.waitFor();
          const words = await text(row);
          const amount = words.match(/\$[\d,.]+/)?.[0];
          report(
            'Search',
            label,
            amount,
            'basis',
            words.includes('50% of available USDC'),
            '5x',
            /5× isolated/i.test(words),
            'no stop',
            /no stop/i.test(words),
          );
          assert.ok(
            amount &&
              parseMoneyUnits(amount) * 2n === free &&
              /Order value · 50% of available USDC/.test(words) &&
              /5× isolated/i.test(words) &&
              /no stop/i.test(words),
          );
          const qty = await review(row, label + ' Search', way, price);
          if (price) assert.equal(qty, ticketQty);
          report('pair', label, 'equal quantity', qty === ticketQty);
        });
      }
    }
    assert.deepEqual(await state(), before);
    report('dismissals', dismissed, 'unchanged balance, no orders, positions or fills');
    assert.equal(dismissed, 8);
  });
report('blocked attempts', blocked, 'failed', JSON.stringify(failures));
assert.equal(blocked, 0);
assert.equal(failures.length, 0);
