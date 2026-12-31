// Which chart does desk Search act on? Real headed Brave on Windows, local TEST services, one throwaway account.
// Chart 2 shows ETH alone while the ticket holds an unsent BTC order. brave-target.json names the builds to compare.
// Order calls are blocked and counted, and the practice venue is read before and after.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const { customerUrl, venueUrl, outboxPath } = JSON.parse(
  fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'),
);
assert.equal(process.platform, 'win32');
assert.ok(process.env.WINDOWS_BRAVE);
for (const url of [customerUrl, venueUrl]) assert.ok(['localhost', '127.0.0.1'].includes(new URL(url).hostname));
const report = (what, record = {}) => console.log('[target]', what, JSON.stringify(record));
const digest = (body) => createHash('sha256').update(body).digest('hex');
const DESK = customerUrl + '/trade/futures?from=film&layout=pro&place=positions';
// One size per machine, so that both run at the same time. Both builds are always timed on the same machine.
const ALL = { 1710: [1710, 980], 5120: [5120, 1440] };
const SIZES = (process.argv[2] ? [process.argv[2]] : Object.keys(ALL)).map((w) => ALL[w]);
assert.ok(SIZES.every(Boolean));
// Two machines per size, each starting with another build, so that a machine that slows down favours neither.
const FIRST = process.argv[3] ?? 'base';
assert.ok(['base', 'candidate'].includes(FIRST));
const REPEATS = 3;
const shots = path.join(process.env.RUNNER_TEMP, 'target-shots');
fs.mkdirSync(shots, { recursive: true });

// ---------------------------------------------------------------- the builds
const root = fs.mkdtempSync(path.join(os.homedir(), 'target-builds-'));
const choice = path.join(process.env.LOCAL_STACK_STATE, 'customer-dist.json');
const builds = {};
for (const [arm, source] of [
  ['base', 'base-dist'],
  ['candidate', 'candidate-dist'],
]) {
  if (!fs.existsSync(source)) continue;
  const dir = path.join(root, arm);
  fs.cpSync(source, dir, { recursive: true });
  builds[arm] = { dir, hash: digest(fs.readFileSync(path.join(dir, 'index.html'))) };
}
assert.ok(builds.base);
const paired = !!builds.candidate;
if (paired) assert.notEqual(builds.base.hash, builds.candidate.hash, 'both arms are the same build');
report('builds', { sha: { base: process.env.BASE_SHA, candidate: process.env.CANDIDATE_SHA || null }, paired });

// ---------------------------------------------------------------- the results: every check, by build and size
const results = [];
function check(at, name, ok, seen, gate = true) {
  results.push({ arm: at.arm, size: at.size, name, ok: !!ok, gate });
  report(ok ? 'ok' : 'NOT', { ...at, name, seen, ...(gate ? {} : { gate: false }) });
}
const times = [];

// ---------------------------------------------------------------- the account
const who = {
  email: 'target-' + randomBytes(8).toString('hex') + '@local-test.invalid',
  password: 'TEST-' + randomBytes(12).toString('base64url') + '-9a',
};
async function code() {
  for (let i = 0; i < 100; i++, await wait(400)) {
    const line =
      fs.existsSync(outboxPath) &&
      fs
        .readFileSync(outboxPath, 'utf8')
        .split('\n')
        .reverse()
        .find((l) => l.includes(who.email));
    if (!line) continue;
    // The mailbox writes some mails as JSON and some as a plain line.
    let text = line;
    try {
      const m = JSON.parse(line);
      text = [m.subject, m.text, m.html, m.code].join(' ');
    } catch {}
    const found = /\b(\d{6})\b/.exec(text);
    if (found) return found[1];
  }
  throw new Error('no local code');
}
async function venue(route, owner) {
  const ask = async (to, body) => {
    const res = await fetch(venueUrl + to, {
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    assert.ok(res.ok);
    return res.json();
  };
  const info = await ask('/venue');
  assert.ok(info.label === 'TEST' && info.venue.practice === true);
  return (await ask(route, { account: { venueId: info.venue.id, owner: owner.toLowerCase(), subAccount: null } })).value;
}
let wallet;
const holdings = async () => ({
  free: (await venue('/balances', wallet)).find((b) => String(b.asset).startsWith('USDC'))?.free ?? null,
  positions: (await venue('/positions', wallet)).length,
  orders: (await venue('/open-orders', wallet)).length,
});
async function enroll(page) {
  page.on('response', async (res) => {
    if (!/embeddedWallet\.(status|create)(\?|$)/.test(res.url()) || !res.ok()) return;
    const body = await res.json().catch(() => null);
    wallet = (Array.isArray(body) ? body[0] : body)?.result?.data?.wallet?.address ?? wallet;
  });
  const field = (name) => page.getByLabel(name, { exact: true });
  await page.goto(customerUrl + '/register');
  await field('Email').fill(who.email);
  await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
  await field('The 6 digits').fill(await code());
  await field('Full name, as on your papers').fill('TEST Windows Replay');
  await field('Born: day month year').fill('14061992');
  await field('Nationality').selectOption('DE');
  await field('Country you live in').selectOption('DE');
  await page.getByRole('radio', { name: 'No', exact: true }).check();
  await field('Choose a password').fill(who.password);
  await page.getByRole('button', { name: 'Open my account', exact: true }).click();
  await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45000 });
  for (let i = 0; i < 90; i++, await wait(500)) if (wallet && Number((await holdings()).free) > 0) return;
  throw new Error('no practice money');
}

// ---------------------------------------------------------------- what the page itself saw, on its own clock
function instrument() {
  const shown = (el) => {
    if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  };
  const input = () => document.querySelector('dialog[open] .cmdPanel input[role=combobox]:focus');
  const row = (re) => [...document.querySelectorAll('dialog[open] [role=option]')].find((el) => re.test(el.innerText));
  const studied = (name) =>
    [...document.querySelectorAll('[data-box] .chart.panel')]
      .filter((el) => el.checkVisibility() && [...el.querySelectorAll('.legend')].some((l) => l.textContent.trim().startsWith(name)))
      .map((el) => el.closest('[data-box]').dataset.box);
  let t = null;
  const add = (type, fn) => window.addEventListener(type, fn, true);
  add('keydown', (e) => {
    if (!t) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      t.k ??= e.timeStamp;
      t.trusted = e.isTrusted;
    } else if (e.key === 'Enter') t.enter ??= e.timeStamp;
    else if (e.key.length === 1) {
      t.first ??= e.timeStamp;
      t.last = e.timeStamp;
    }
  });
  const tick = (now) => {
    if (!t || t.done) return;
    t.gap = Math.max(t.gap, t.prior ? now - t.prior : 0);
    t.prior = now;
    const at = performance.now(),
      el = input();
    if (el && shown(el)) {
      t.focus ??= at;
      if (t.first && el.value) t.echo ??= at;
    }
    // The answer counts once it stands readable in two frames running, with every letter typed.
    const said = el?.value === t.words && row(t.want);
    const text = said && shown(said) ? said.innerText.match(t.want)[0] : null;
    if (text && text === t.text) t.answer ??= t.seen;
    if (text !== t.text) t.seen = text ? at : null;
    t.text = text;
    if (t.enter && t.study) {
      const on = studied(t.study).join(' ');
      if (on !== t.before) t.drawn ??= at;
    }
    requestAnimationFrame(tick);
  };
  window.target = {
    start(words, want, study) {
      t = { words, want: new RegExp(want), study, before: study ? studied(study).join(' ') : null, gap: 0 };
      requestAnimationFrame(tick);
    },
    stop() {
      const r = t;
      t = null;
      const since = (a, b) => (r[a] && r[b] ? Math.round(r[b] - r[a]) : null);
      return {
        trusted: r.trusted ?? null,
        text: r.text ?? null,
        focusMs: since('k', 'focus'),
        echoMs: since('first', 'echo'),
        answerMs: since('first', 'answer'),
        answerAfterLastMs: since('last', 'answer'),
        appliedMs: since('enter', 'drawn'),
        longestFrameMs: Math.round(r.gap),
      };
    },
    answered: () => !!t?.answer,
    drawn: () => !!t?.drawn,
    studied,
    remember: () => (window.held = document.activeElement),
    // A plain description, so that the log can say where the keyboard went.
    focus() {
      const el = document.activeElement;
      return {
        same: el === window.held,
        on: el === document.body ? 'page' : el.tagName.toLowerCase() + ' ' + (el.getAttribute('aria-label') ?? '').slice(0, 60),
        box: el.closest('[data-box]')?.dataset.box ?? null,
      };
    },
    look: () => {
      const q = document.querySelector('.chartPreview .chart[data-market]');
      return q ? q.dataset.market : null;
    },
    desk: () => {
      const market = (id) => document.querySelector('[data-box=' + id + '] :is(.chart,.ticket)[data-market]')?.dataset.market ?? null;
      const value = (label) =>
        document.querySelector('[data-box=ticket1] [data-label="' + label + '"] input')?.value.replace(/[^0-9.]/g, '') ?? null;
      return {
        chart1: market('chart1'),
        chart2: market('chart2'),
        ticket: market('ticket1'),
        limit: value('Limit price'),
        size: value('Size'),
        charts: document.querySelectorAll('.chart.panel').length,
        dialog: !!document.querySelector('dialog[open]'),
      };
    },
  };
}
const DRAFT = { chart1: 'BTC-PERP', chart2: 'ETH-PERP', ticket: 'BTC-PERP', limit: '57123', size: '0.002' };

// ---------------------------------------------------------------- Windows itself: the window and the keyboard
const browserPid = async (page) => {
  const cdp = await page.context().browser().newBrowserCDPSession();
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  await cdp.detach();
  return processInfo.find((p) => p.type === 'browser').id;
};
/** Keys through Windows, sent only while Brave owns the foreground. Returns the exit code: 0 sent, 3 not in front. */
async function osKeys(page, words) {
  assert.match(words, /^[a-z0-9 ]+$/);
  const ps = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$ErrorActionPreference='Stop'
      Add-Type -AssemblyName System.Windows.Forms
      Add-Type -Name Front -Namespace T -MemberDefinition '
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr w, out uint o);
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr w);'
      $b=Get-Process -Id ${await browserPid(page)}
      function Front { [uint32]$o=0; [void][T.Front]::GetWindowThreadProcessId([T.Front]::GetForegroundWindow(),[ref]$o); return $o -eq $b.Id }
      if (!(Front)) { [void][T.Front]::SetForegroundWindow($b.MainWindowHandle); Start-Sleep -Milliseconds 350 }
      if (!(Front)) { exit 3 }
      [System.Windows.Forms.SendKeys]::SendWait('^k'); Start-Sleep -Milliseconds 900
      if (!(Front)) { exit 6 }
      [System.Windows.Forms.SendKeys]::SendWait('${words}')`,
    ],
    { timeout: 25000, windowsHide: true, stdio: 'ignore' },
  );
  return (await once(ps, 'exit'))[0];
}
/** A real Brave window of that size where Windows allows one. Only else the page is told a size, and the log says so. */
async function sized(page, width, height) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
  const inner = () =>
    page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, outerWidth, outerHeight, screen.width, screen.height]);
  // outerWidth says the same as innerWidth here, so the frame is measured from the window's own bounds.
  let bounds = { left: 0, top: 0, width, height };
  for (let i = 0; i < 4; i++) {
    await cdp.send('Browser.setWindowBounds', { windowId, bounds });
    await wait(400);
    const [w, h] = await inner();
    if (w === width && h === height) break;
    bounds = (await cdp.send('Browser.getWindowBounds', { windowId })).bounds;
    delete bounds.windowState;
    bounds = { ...bounds, width: bounds.width + width - w, height: bounds.height + height - h };
  }
  const outer = (await cdp.send('Browser.getWindowBounds', { windowId })).bounds;
  let now = await inner();
  // The bars of Brave and Windows take a little of a 1080 high display. A real window counts from 940 on.
  const real = now[0] === width && (now[1] === height || (width === 1710 && now[1] >= 940));
  const window = now;
  if (!real) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      screenWidth: width,
      screenHeight: height + 105,
      mobile: false,
    });
    await wait(500);
    now = await inner();
  }
  report('window', {
    size: width + 'x' + height,
    realWindow: real,
    page: now.slice(0, 3),
    realPage: window.slice(0, 2),
    braveWindow: [outer.width, outer.height],
    windowsDisplay: window.slice(5),
  });
  assert.deepEqual([now[0], now[2]], [width, 1]);
  assert.ok(real || now[1] === height);
  return real;
}

// ---------------------------------------------------------------- the steps a person takes
const FIELD = 'dialog[open] .cmdPanel input[role=combobox]:focus';
const ALERT = 'Tell me when .{1,24}? (?:falls|rises) to \\$?1,800';
const coin = (text) => /when (\w+) /.exec(text ?? '')?.[1] ?? null;

async function openDesk(page, arm, saved) {
  await page.goto(customerUrl + '/push-sw.js');
  await page.evaluate((all) => {
    localStorage.clear();
    sessionStorage.clear();
    for (const [k, v] of Object.entries(all.local)) localStorage.setItem(k, v);
    for (const [k, v] of Object.entries(all.session)) sessionStorage.setItem(k, v);
  }, saved);
  fs.writeFileSync(choice, JSON.stringify({ path: builds[arm].dir }));
  const from = Date.now();
  const res = await page.goto(DESK, { waitUntil: 'domcontentloaded' });
  assert.equal(digest(await res.body()), builds[arm].hash, 'the wrong build was served');
  await page.waitForFunction(
    () =>
      document.querySelector('.topbar [data-goes=account]') &&
      !document.querySelector('#desk-frame') &&
      document.querySelector('.topbar .active')?.ariaLabel === 'Pro desk' &&
      ['chart1', 'chart2'].every((id) => /\d/.test(document.querySelector('[data-box=' + id + '] .ohlc b')?.textContent ?? '')),
    null,
    { timeout: 45000 },
  );
  const readyMs = Date.now() - from;
  await page.evaluate(instrument);
  await wait(1500);
  return readyMs;
}
async function ethInChart2(page) {
  await page.locator('[data-menu="chart2"]:visible').first().click();
  const menu = page.locator('.deskPop:popover-open');
  await menu.getByRole('button', { name: 'Alone', exact: true }).click();
  await menu.getByRole('button', { name: 'Change market', exact: true }).click();
  await menu.getByLabel('Find market', { exact: true }).fill('ETH');
  await wait(300);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-box=chart2] .chart[data-market="ETH-PERP"]');
    return el && /\d/.test(el.querySelector('.ohlc b')?.textContent ?? '') && !document.querySelector('.deskPop:popover-open');
  });
}
async function btcDraft(page) {
  const form = page.locator('[data-box=ticket1] .ticket[data-market="BTC-PERP"] form');
  const type = async (label, value) => {
    await form.locator('[data-label="' + label + '"] input').click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type(value, { delay: 40 });
  };
  await form.getByRole('button', { name: 'limit', exact: true }).click();
  await type('Limit price', DRAFT.limit);
  await form.getByRole('combobox', { name: 'Size in', exact: true }).click();
  await form.locator('[role=option][data-unit=base]').click();
  await type('Size', DRAFT.size);
  await page.keyboard.press('Tab');
}
/** The ways to pick a chart. None of them presses on the candles: that offers the price to an order. */
const PICK = {
  // The chart's own name or menu, opened and closed again: the keyboard stays on it.
  async button(page, box) {
    const el = page.locator('[data-box=' + box + '] :is([data-pick],[data-menu]):visible').first();
    await el.click();
    await page.keyboard.press('Escape');
  },
  // Only the keyboard: from that button on with Tab until the candles have the focus.
  async keyboard(page, box) {
    await PICK.button(page, box);
    for (let i = 0; i < 40; i++) {
      if (await page.evaluate((b) => document.activeElement.matches('[data-box=' + b + '] canvas[tabindex]'), box)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error('Tab never reached the candles');
  },
  // A press on the empty part of the chart's head. No button takes the focus.
  async head(page, box) {
    const spot = await page.evaluate((b) => {
      const r = document.querySelector('[data-box=' + b + '] .tools .grow')?.getBoundingClientRect();
      return r && r.width > 12 ? [r.x + r.width / 2, r.y + Math.max(2, r.height / 2)] : null;
    }, box);
    if (!spot) return false;
    await page.mouse.click(...spot);
  },
  async ticket(page) {
    await page.locator('[data-box=ticket1] [data-label="Size"] input').click();
  },
};
async function type(page, words, want, study, mouse = false) {
  await page.evaluate(([w, r, s]) => (window.target.remember(), window.target.start(w, r, s)), [words, want, study ?? null]);
  if (mouse) await page.locator('.topbar [data-goes=search]:visible').first().click();
  else await page.keyboard.press('Control+k');
  await page.locator(FIELD).waitFor({ timeout: 8000 });
  await page.keyboard.type(words, { delay: 45 });
  await page.waitForFunction(() => window.target.answered(), null, { timeout: 6000 }).catch(() => {});
}
/** Escape until the desk is free again. How often it took is part of the result. */
async function leave(page) {
  let presses = 0;
  while ((await page.locator('dialog[open]').count()) && presses < 4) {
    await page.keyboard.press('Escape');
    presses++;
    await wait(120);
  }
  return presses;
}
async function same(page, at, name) {
  const desk = await page.evaluate(() => window.target.desk());
  const ok = Object.entries(DRAFT).every(([k, v]) => desk[k] === v) && !desk.dialog;
  check(at, 'BTC draft and both charts unchanged', ok, ok ? name : { after: name, ...desk });
}
async function alertTrial(page, at, { pick, box, words = 'alert 1800', expect, name, gate = true, native = false, mouse = false, shot }) {
  if (pick && (await PICK[pick](page, box)) === false) return report('skipped', { ...at, name, why: 'no empty place in that head' });
  await wait(250);
  let sent = 0;
  if (native) {
    await page.evaluate(([w, r]) => (window.target.remember(), window.target.start(w, r, null)), [words, ALERT]);
    sent = await osKeys(page, words);
    if (sent === 0) await page.waitForFunction(() => window.target.answered(), null, { timeout: 6000 }).catch(() => {});
  } else await type(page, words, ALERT, null, mouse);
  // Quick look waits 120 ms. What stands there after that is what a person reads.
  await wait(650);
  const look = await page.evaluate(() => window.target.look());
  if (shot)
    await page.screenshot({
      path: path.join(shots, `${at.arm}-${at.size}-${shot}.png`),
      mask: [page.locator('.topbar')],
      maskColor: '#222',
    });
  const t = await page.evaluate(() => window.target.stop());
  const presses = await leave(page);
  const focus = await page.evaluate(() => window.target.focus());
  if (sent) return check(at, name, false, { windowsRefused: sent });
  check(at, name, coin(t.text) === expect, { says: t.text, quickLook: look }, gate);
  if (!mouse) check(at, 'keys arrived trusted', t.trusted === true, t.trusted);
  // A press on an empty place leaves the focus on the page, so there is nothing to give back.
  // The page itself is never where it was: every trial but that one starts on a chart or in the ticket.
  if (pick === 'ticket')
    check(at, 'focus back in the ticket after Escape', focus.same && focus.on !== 'page', { ...focus, presses }, false);
  else if (pick !== 'head')
    check(at, 'focus back where it was after Escape', focus.same && focus.on !== 'page', { ...focus, presses, from: name });
  times.push({ ...at, kind: native ? 'windows keys' : mouse ? 'mouse' : 'alert', ...t, text: undefined });
  await same(page, at, name);
}
async function studyTrial(page, at, { pick, box, title, expect, name, shot }) {
  if (pick) await PICK[pick](page, box);
  await wait(250);
  await type(page, 'macd', title, 'MACD');
  const option = await page.evaluate(() =>
    document.querySelector('dialog[open] [role=option][aria-selected=true]')?.innerText.replace(/\s+/g, ' ').slice(0, 90),
  );
  const offered = new RegExp(title).test(option ?? '');
  if (offered) {
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.target.drawn(), null, { timeout: 6000 }).catch(() => {});
  }
  await wait(500);
  const on = await page.evaluate(() => window.target.studied('MACD'));
  const focus = await page.evaluate(() => window.target.focus());
  const t = await page.evaluate(() => window.target.stop());
  if (shot)
    await page.screenshot({
      path: path.join(shots, `${at.arm}-${at.size}-${shot}.png`),
      mask: [page.locator('.topbar')],
      maskColor: '#222',
    });
  const presses = await leave(page);
  check(at, name, offered && on.join(' ') === expect.join(' '), { offered: option, macdOn: on });
  if (offered)
    check(at, 'focus back where it was after a chart change', focus.same && focus.on !== 'page' && !presses, {
      ...focus,
      stillOpen: presses,
      from: name,
    });
  times.push({ ...at, kind: 'macd', ...t, text: undefined });
  await same(page, at, name);
}

// A list in its own window is still linked to the order. It has to ask before it takes the BTC order to another market.
async function listInOwnWindow(page, at, shot) {
  await page.locator('[data-menu="watchlist1"]:visible').first().click();
  const opened = page.waitForEvent('popup', { timeout: 10000 });
  await page
    .locator('.deskPop:popover-open')
    .getByRole('button', { name: /^Own window/ })
    .click();
  const list = await opened;
  const eth = list.locator('.watchrow[data-goes="coin ETH-PERP"]').first();
  const ask = list.locator('dialog[open]');
  const market = () => page.evaluate(() => window.target.desk().ticket);
  await eth.click({ timeout: 8000 });
  const asked = await ask.waitFor({ timeout: 3000 }).then(
    () => true,
    () => false,
  );
  const first = await list.evaluate(() => document.activeElement?.innerText?.trim() ?? null);
  if (shot) await list.screenshot({ path: path.join(shots, `${at.arm}-${at.size}-list-asks.png`) }).catch(() => {});
  check(at, 'list in its own window: ETH pressed, it asks and the BTC order stays', asked && (await market()) === 'BTC-PERP', {
    asked,
    focusOn: first?.slice(0, 40),
    ticket: await market(),
  });
  if (asked) {
    check(at, 'its question starts on Keep BTC-PERP', !!first?.startsWith('Keep BTC-PERP'), first?.slice(0, 40));
    await list.keyboard.press('Enter');
    await ask.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    await same(page, at, 'Keep BTC-PERP');
    // Asked for, it still changes. A list that never moved the order would pass everything above.
    await eth.click();
    await ask.getByRole('button', { name: 'Change order to ETH-PERP', exact: true }).click();
    await wait(600);
    check(at, 'confirmed there, the order goes to ETH', (await market()) === 'ETH-PERP', await market());
  }
  // Is it dressed like the desk? By now its files had seconds to arrive.
  const dress = () => ({
    row: getComputedStyle(document.querySelector('.watchrow')).display,
    sheets: [...document.querySelectorAll('style,link[rel=stylesheet]')].map((el) => {
      let rules = null;
      try {
        rules = el.sheet?.cssRules.length ?? null;
      } catch (e) {
        rules = e.name;
      }
      return [el.tagName, (el.href ?? '').split('/').pop(), el.media ?? '', rules];
    }),
    base: document.baseURI.replace(/\?.*/, ''),
  });
  const own = await list.evaluate(dress).catch(() => null);
  if (shot) await list.screenshot({ path: path.join(shots, `${at.arm}-${at.size}-list-later.png`) }).catch(() => {});
  check(
    at,
    'the list in its own window is dressed like the desk',
    !!own && own.row !== 'block' && own.sheets.every((x) => x[3] !== null),
    own,
    false,
  );
  await list.close();
}

// ---------------------------------------------------------------- one sitting: a fresh desk, then everything once
async function sitting(page, arm, size, block, saved) {
  const at = { arm, size, block };
  const readyMs = await openDesk(page, arm, saved);
  const start = await page.evaluate(() => window.target.desk());
  report('desk', { ...at, readyMs, charts: start.charts });
  assert.ok(start.chart2 === 'BTC-PERP' && !(await page.evaluate(() => window.target.studied('MACD'))).length, 'the desk was not fresh');
  await ethInChart2(page);
  await btcDraft(page);
  await same(page, at, 'the setup');
  const first = FIRST === 'base';
  for (let i = 0; i < REPEATS; i++) {
    for (const pick of ['button', 'keyboard', 'head'])
      await alertTrial(page, at, {
        pick,
        box: 'chart2',
        expect: 'ETH',
        name: 'ETH picked by ' + pick + ': alert 1800 says ETH',
        gate: pick !== 'head',
        shot: first && !i && pick === 'keyboard' && 'alert',
      });
    if (!i) {
      await PICK.keyboard(page, 'chart2');
      await alertTrial(page, at, { expect: 'ETH', name: 'ETH picked, first Search: alert 1800 says ETH' });
      await alertTrial(page, at, { expect: 'ETH', name: 'ETH still picked after Escape: alert 1800 says ETH' });
    }
    // Through Windows itself, on every machine and in every round.
    await alertTrial(page, at, {
      pick: 'keyboard',
      box: 'chart2',
      expect: 'ETH',
      native: true,
      name: 'Windows keys, ETH picked: alert 1800 says ETH',
    });
  }
  await alertTrial(page, at, {
    pick: 'keyboard',
    box: 'chart2',
    expect: 'ETH',
    mouse: true,
    name: 'ETH picked, Search pressed with the mouse: alert 1800 says ETH',
  });
  // The other way round, or a build that always answers ETH would pass.
  await alertTrial(page, at, {
    pick: 'keyboard',
    box: 'chart2',
    words: 'alert btc 1800',
    expect: 'BTC',
    name: 'ETH picked, BTC typed: says BTC',
  });
  await alertTrial(page, at, { pick: 'keyboard', box: 'chart1', expect: 'BTC', name: 'BTC chart picked: alert 1800 says BTC' });
  await alertTrial(page, at, { pick: 'ticket', expect: 'BTC', name: 'BTC ticket picked: alert 1800 says BTC' });
  const ADD = 'Add MACD',
    OFF = 'Take off MACD';
  await studyTrial(page, at, {
    pick: 'keyboard',
    box: 'chart2',
    title: ADD,
    expect: ['chart2'],
    name: 'ETH picked: Add MACD goes on ETH only',
    shot: first && 'macd',
  });
  // Baseline puts it on BTC. Clear it from wherever it went, so that the next step starts clean.
  if ((await page.evaluate(() => window.target.studied('MACD'))).join(' ') === 'chart2')
    await studyTrial(page, at, { pick: 'keyboard', box: 'chart2', title: OFF, expect: [], name: 'ETH picked: Take off MACD clears ETH' });
  else await studyTrial(page, at, { pick: 'keyboard', box: 'chart1', title: OFF, expect: [], name: 'cleared from the first chart' });
  await studyTrial(page, at, {
    pick: 'keyboard',
    box: 'chart1',
    title: ADD,
    expect: ['chart1'],
    name: 'BTC chart picked: Add MACD goes on BTC only',
  });
  await listInOwnWindow(page, at, first);
}

// ---------------------------------------------------------------- run
const profile = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'target-profile-'));
const context = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.WINDOWS_BRAVE,
  headless: false,
  ignoreDefaultArgs: true,
  viewport: null,
  timeout: 30000,
  args: ['--remote-debugging-pipe', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', 'about:blank'],
});
let failed = null;
const calls = { order: 0, alert: 0 };
let errors = 0;
try {
  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(15000);
  page.on('pageerror', () => errors++);
  await enroll(page);
  report('signed in');
  const before = await holdings();
  assert.ok(before.positions === 0 && before.orders === 0);
  // From here on nothing that opens, signs or sends an order, and no new alert, leaves the browser.
  const ORDER = /\/venue\/(session\/start|prepare|submit)(\?|$)/,
    ALERTS = /create\w*alert|alerts?[./]create/i;
  // On this page only. A panel in its own window runs in here too, and catching that window's files would leave it undressed.
  await page.route(ORDER, (route) => (calls.order++, route.abort()));
  await page.route(ALERTS, (route) => (calls.alert++, route.abort()));
  await page.goto(DESK, { waitUntil: 'domcontentloaded' });
  await page.locator('.topbar [data-goes=account]').first().waitFor({ timeout: 45000 });
  await wait(2500);
  const saved = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
  // Planted calls: a guard that catches nothing would also report nothing.
  await page.evaluate(() =>
    Promise.allSettled(
      ['/venue/submit', '/venue/prepare', '/venue/session/start', '/notify.createAlert'].map((to) => fetch(to, { method: 'POST' })),
    ),
  );
  report('planted calls caught', calls);
  assert.deepEqual(calls, { order: 3, alert: 1 });
  calls.order = calls.alert = 0;
  const env = await page.evaluate(() => ({ brave: !!navigator.brave, headless: navigator.userAgent.includes('Headless') }));
  assert.deepEqual(env, { brave: true, headless: false });
  for (const [width, height] of SIZES) {
    await page.bringToFront();
    await sized(page, width, height);
    assert.ok(await page.evaluate(() => document.hasFocus() && document.visibilityState === 'visible'));
    const order = !paired ? ['base'] : FIRST === 'base' ? ['base', 'candidate'] : ['candidate', 'base'];
    for (const [i, arm] of order.entries()) {
      try {
        await sitting(page, arm, width, i + 1, saved);
      } catch (e) {
        await page
          .screenshot({
            path: path.join(shots, `stopped-${arm}-${width}-${i + 1}.png`),
            mask: [page.locator('.topbar')],
            maskColor: '#222',
          })
          .catch(() => {});
        check({ arm, size: width, block: i + 1 }, 'the sitting reached its end', false, {
          error: String(e.message).split('\n')[0].slice(0, 200),
          line: e.stack?.match(/brave-target\.mjs:\d+/)?.[0],
        });
      }
    }
  }
  const after = await holdings();
  const quiet = calls.order === 0 && calls.alert === 0 && JSON.stringify(after) === JSON.stringify(before);
  check({ arm: 'all', size: 'all' }, 'no order call, no alert set, same money, no position', quiet, {
    calls,
    before,
    after,
    pageErrors: errors,
  });
} catch (e) {
  failed = { error: String(e.message).split('\n')[0].slice(0, 200), line: e.stack?.match(/brave-target\.mjs:\d+/)?.[0] };
  report('STOPPED', failed);
} finally {
  await context.close().catch(() => {});
}

// ---------------------------------------------------------------- the verdict
const median = (list) => {
  const s = list.filter((n) => typeof n === 'number').sort((a, b) => a - b);
  return s.length ? { n: s.length, median: s[Math.floor((s.length - 1) / 2)], slowest: s.at(-1) } : null;
};
const lines = ['| Check | Size | ' + Object.keys(builds).join(' | ') + ' |', '|---|---|' + '---|'.repeat(Object.keys(builds).length)];
const names = [...new Set(results.map((r) => r.name + '\u0000' + r.size))];
const count = (name, size, arm) => {
  const of = results.filter((r) => r.name === name && String(r.size) === size && r.arm === arm);
  return of.length ? of.filter((r) => r.ok).length + '/' + of.length : '–';
};
for (const key of names) {
  const [name, size] = key.split('\u0000');
  if (size === 'all')
    lines.push(
      `| ${name} | all | ${Object.keys(builds)
        .map(() => count(name, size, 'all'))
        .join(' | ')} |`,
    );
  else
    lines.push(
      `| ${name} | ${size} | ${Object.keys(builds)
        .map((arm) => count(name, size, arm))
        .join(' | ')} |`,
    );
}
lines.push(
  '',
  '| Time in ms: median / slowest (n) | Size | ' + Object.keys(builds).join(' | ') + ' |',
  '|---|---|' + '---|'.repeat(Object.keys(builds).length),
);
for (const [kind, of, label] of [
  ['alert', 'focusMs', 'Ctrl K to a ready field'],
  ['alert', 'echoMs', 'first letter to visible typing'],
  ['alert', 'answerMs', 'first letter to the alert answer'],
  ['alert', 'answerAfterLastMs', 'last letter to the alert answer'],
  ['windows keys', 'answerAfterLastMs', 'Windows keys: last letter to the alert answer'],
  ['macd', 'appliedMs', 'Enter to MACD on a chart'],
])
  for (const [size] of SIZES)
    lines.push(
      `| ${label} | ${size} | ${Object.keys(builds)
        .map((arm) => {
          const m = median(times.filter((t) => t.kind === kind && t.size === size && t.arm === arm).map((t) => t[of]));
          return m ? `${m.median} / ${m.slowest} (${m.n})` : '–';
        })
        .join(' | ')} |`,
    );
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
for (const t of times) report('time', t);

// What the old build is known to do wrong. Anything else that fails there means the proof itself is off.
const WRONG = /says ETH|goes on ETH only|^the MACD row says|^list in its own window/;
const bad = (arm) => results.filter((r) => r.gate && !r.ok && (r.arm === arm || r.arm === 'all'));
// The baseline has to get the target wrong, or this proof couldn't tell the builds apart.
const reproduced = SIZES.map(([w]) => String(w)).every((s) =>
  results.some((r) => r.arm === 'base' && String(r.size) === s && WRONG.test(r.name) && !r.ok),
);
const verdict = paired
  ? !failed && reproduced && bad('candidate').length === 0
  : !failed && reproduced && bad('base').every((r) => WRONG.test(r.name) || /^focus|^cleared/.test(r.name));
report('verdict', {
  ok: verdict,
  mode: paired ? 'candidate against base' : 'base only',
  baseGetsTheTargetWrong: reproduced,
  failing: [...new Set(bad(paired ? 'candidate' : 'base').map((r) => r.size + ' ' + r.name))],
});
if (!verdict) process.exitCode = 1;
