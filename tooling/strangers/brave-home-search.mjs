// Separate from the recorded walks. Each test uses a fresh local Windows profile with Brave's own browser defaults.
import { instrument } from './home-timing.mjs';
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
    .find((x) => /brave-home-search\.mjs:/.test(x))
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
      if (['/venue/session/start', '/venue/prepare', '/venue/submit'].some((path) => url.pathname.endsWith(path))) return refuse();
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
    const selector = '.glass .palette input[aria-label="Search or say what to do"]';
    // Measure event creation, handling and the first frame showing an answer separately.
    await page.addInitScript((selector) => {
      const now = () => Math.round(performance.now());
      performance.mark('home-clock');
      window.framesHome = [];
      if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
        new PerformanceObserver((list) => {
          for (const f of list.getEntries())
            window.framesHome.push([
              Math.round(f.startTime),
              Math.round(f.duration),
              Math.round(f.blockingDuration),
              Math.round(f.renderStart),
              Math.round(f.styleAndLayoutStart),
              f.scripts
                .filter((s) => s.duration > 5)
                .sort((a, b) => b.duration - a.duration)
                .slice(0, 6)
                .map((s) => [
                  Math.round(s.executionStart),
                  Math.round(s.duration),
                  Math.round(s.forcedStyleAndLayoutDuration),
                  s.invokerType,
                  s.sourceURL.match(/\/assets\/([\w.-]+\.js)/)?.[1] ?? '',
                  /^[\w$ .-]{1,70}$/.test(s.sourceFunctionName) ? s.sourceFunctionName : '',
                ]),
            ]);
        }).observe({ type: 'long-animation-frame', buffered: true });
      }
      const slow = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) slow.push([Math.round(e.startTime), Math.round(e.duration)]);
      }).observe({ type: 'longtask', buffered: true });
      let m = null,
        old = '',
        query = '';
      const rows = () => Array.from(document.querySelectorAll('.palette .found .a-top h4,.palette .found .fline .name'));
      const words = (el) => el.textContent.replace(/\s+/g, ' ').trim();
      const visible = (el) => {
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
        const r = el.getBoundingClientRect();
        const parent = el.closest('.found').getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.bottom > Math.max(0, parent.top) &&
          r.top < Math.min(innerHeight, parent.bottom) &&
          r.left < innerWidth &&
          r.right > 0
        );
      };
      const answers = () => {
        if (!m || m.after || !m.key || now() - m.key > 20000) return;
        const input = document.querySelector(selector);
        if (document.querySelector('.palette .found[aria-busy=true]')) m.placeholder ??= now();
        if (document.querySelector('.palette .found:not([aria-busy])')) m.panel ??= now();
        const fields = rows();
        const current = fields.slice(0, 3).map(words).join('|');
        if (current && current !== old && fields.slice(0, 3).some(visible)) m.changed ??= now();
        const full =
          query === 'sol' ? /sol/i : query === 'withdraw 5' ? /from trading to (?:your )?wallet/i : /from (?:your )?wallet to trading/i;
        const target = input?.value === query && fields.find((el) => full.test(words(el)) && visible(el));
        if (target) {
          m.result ??= now();
          if (m.previous) {
            m.after = now();
            return;
          }
        }
        m.previous = !!target;
        requestAnimationFrame(answers);
      };
      window.arm = (q) => {
        query = q;
        old = '';
        m = { digits: [], start: now(), focus: null, downs: 0, clicks: 0, keys: 0, inputs: 0, trusted: true, missed: 0 };
      };
      window.read = () => {
        const el = document.querySelector(selector);
        const end = m.after ?? now();
        const tasks = slow.filter(([start, duration]) => start + duration >= m.down && start <= end);
        const time = (ms) => (Number.isFinite(ms) ? Math.round(ms) : null);
        return {
          ...m,
          wall: now(),
          width: innerWidth,
          height: innerHeight,
          brave: !!navigator.brave,
          front: document.visibilityState === 'visible' && document.hasFocus(),
          home: location.pathname === '/home',
          active: el === document.activeElement,
          correct: el?.value === query,
          rows: rows().length,
          expected: query.length,
          slow: tasks.length,
          peak: Math.max(0, ...tasks.map((t) => t[1])),
          busy: tasks.reduce((s, [a, d]) => s + Math.max(0, Math.min(a + d, end) - Math.max(a, m.down)), 0),
          focusDelay: time(m.focus - m.down),
          firstChanged: time(m.changed - m.key),
          firstResult: time(m.result - m.key),
          lastResult: time(m.result - m.lastKey),
          typed: time(m.lastKey - m.key),
          keyQueue: time(m.heard - m.key),
        };
      };
      window.done = () => !!m?.after;
      window.disarm = () => {
        m = null;
      };
      addEventListener(
        'pointerdown',
        (e) => {
          if (!m) return;
          m.downs++;
          m.down = Math.round(e.timeStamp);
          m.received = now();
          m.hit = e.target.matches(selector);
          m.trusted &&= e.isTrusted;
        },
        true,
      );
      addEventListener(
        'click',
        (e) => {
          if (m && e.target.matches(selector)) m.clicks++;
        },
        true,
      );
      addEventListener(
        'focusin',
        (e) => {
          if (m && e.target.matches(selector) && !e.target.disabled && !e.target.readOnly) m.focus ??= now();
        },
        true,
      );
      addEventListener(
        'keydown',
        (e) => {
          if (!m || e.key.length !== 1) return;
          if (!e.target.matches(selector)) {
            m.missed++;
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
          }
          if (!m.keys) {
            old = rows().slice(0, 3).map(words).join('|');
            m.key = Math.round(e.timeStamp);
            m.heard = now();
            requestAnimationFrame(answers);
          }
          m.digits.push([Math.round(e.timeStamp), now()]);
          m.keys++;
          m.lastKey = Math.round(e.timeStamp);
          m.trusted &&= e.isTrusted;
        },
        true,
      );
      addEventListener(
        'keyup',
        (e) => {
          if (m?.digits.length && e.key.length === 1) m.digits.at(-1)[2] = now();
        },
        true,
      );
      addEventListener(
        'input',
        (e) => {
          if (m && e.target.matches(selector)) {
            if (m.digits.length) m.digits.at(-1)[3] = now();
            m.inputs++;
            m.input ??= now();
            m.lastInput = now();
            m.trusted &&= e.isTrusted;
          }
        },
        true,
      );
    }, selector);
    // Each pair starts on a new Home document. The second search uses the already loaded results panel.
    for (const trial of [0, 1, 2, 3]) {
      const mode = 'early',
        query = 'withdraw 5';
      const measurements = [];
      const finish = trial === 0 ? null : await instrument(page, trial);
      await page.goto(customerUrl + '/home', { waitUntil: 'domcontentloaded' });
      const field = page.locator(selector);
      for (const phase of ['cold', 'warm']) {
        const label = [trial, mode, query, phase].join(' ');
        try {
          await page.evaluate((q) => window.arm(q), query);
          const start = Date.now();
          if (mode === 'locator') await field.click();
          else {
            const hit = await page.waitForFunction((selector) => {
              const el = document.querySelector(selector);
              if (
                !el ||
                el.disabled ||
                el.readOnly ||
                el.closest('[inert]') ||
                !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
              )
                return false;
              const r = el.getBoundingClientRect(),
                x = r.x + r.width / 2,
                y = r.y + r.height / 2;
              return document.elementFromPoint(x, y) === el ? [x, y] : false;
            }, selector);
            await page.mouse.click(...(await hit.jsonValue()));
          }
          const delivered = Date.now() - start;
          await page.keyboard.type(query);
          await page.waitForFunction(() => window.done(), null, { timeout: 16000 });
          const m = await page.evaluate(() => window.read());
          report(label, 'clickWall', delivered, JSON.stringify(m));
          measurements.push(m);
          assert.ok(
            m.hit &&
              m.home &&
              m.trusted &&
              m.brave &&
              m.front &&
              m.active &&
              m.correct &&
              m.width === profile.width &&
              m.height === profile.height,
          );
          assert.ok(
            m.focus &&
              m.downs === 1 &&
              m.clicks === 1 &&
              !m.missed &&
              m.inputs === m.expected &&
              m.keys === m.expected &&
              m.after &&
              m.result,
          );
          await page.evaluate(() => window.disarm());
          await page.keyboard.press('Escape');
          await page.waitForFunction((selector) => document.querySelector(selector)?.value === '', selector);
          await page.keyboard.press('Escape');
          await page.waitForFunction(
            (selector) => document.activeElement !== document.querySelector(selector) && !document.querySelector('.palette.open'),
            selector,
          );
        } catch (e) {
          report('FAIL', label, ...trace(e), JSON.stringify(await page.evaluate(() => window.read()).catch(() => null)));
          failures.push(label);
          break;
        }
      }
      if (finish) await finish(measurements);
      assert.deepEqual(await state(), before);
    }
    report('unchanged balances, no orders, positions or fills');
  });
report('blocked attempts', blocked, 'failed', JSON.stringify(failures));
assert.equal(blocked, 0);
assert.equal(failures.length, 0);
