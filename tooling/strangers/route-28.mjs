#!/usr/bin/env node
// The whole way once, in this machine's real Chrome against the practice stack: the desk the film ends on, a reload, the recorded trade and its two ends, a
// new account made from there, an order in one sentence, "Am I safe?", and out again. Test accounts and play data of this machine only.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { faultsOf, sweep } from './look.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  out = process.argv[2],
  mac = process.platform === 'darwin',
  { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test'),
  ready = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8')),
  front = ready.customerUrl.replace(/\/$/, ''),
  mails = ready.outboxPath ?? path.join(process.env.LOCAL_STACK_STATE, 'outbox.jsonl'),
  say = (...words) => console.log('ROUTE', ...words);
fs.mkdirSync(out, { recursive: true });
say('ready file has', Object.keys(ready).join(' '));

const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--no-first-run'] }),
  scale = mac ? 2 : 1.25,
  context = await browser.newContext({
    viewport: mac ? { width: 1710, height: 980 } : { width: 1536, height: 730 },
    deviceScaleFactor: scale,
    locale: 'en-GB',
  }),
  page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send('WebAuthn.enable');
await cdp.send('WebAuthn.addVirtualAuthenticator', {
  options: {
    protocol: 'ctap2',
    transport: 'internal',
    hasResidentKey: true,
    hasUserVerification: true,
    isUserVerified: true,
    automaticPresenceSimulation: true,
  },
});
const faults = [];
page.on('pageerror', (e) => faults.push(`page: ${String(e).slice(0, 200)}`));
page.on('response', (r) => r.status() >= 500 && faults.push(`${r.status()} ${new URL(r.url()).pathname}`));

const words = () => page.evaluate(() => document.body.innerText.replace(/\s*\n+\s*/g, ' | ')).catch(() => '');
async function seen(what, ms) {
  const from = Date.now();
  while (Date.now() - from < ms) {
    if (what.test(await words())) return Date.now() - from;
    await wait(30);
  }
  return null;
}
let bad = 0,
  row = 0,
  n = 0;
async function step(name, does, what, ms = 15_000) {
  const mark = faults.length,
    from = Date.now();
  let why = '';
  try {
    await does();
  } catch (e) {
    why = String(e.message).split('\n')[0].slice(0, 160);
  }
  const pressed = Date.now() - from,
    came = await seen(what, ms);
  await wait(900);
  await page.screenshot({ path: path.join(out, `route-${String(++n).padStart(2, '0')}-${name}.png`) }).catch(() => {});
  const ok = came !== null && !why;
  const cut = await faultsOf(page).catch(() => []);
  if (cut.length) say(`look at ${name}\n   ${cut.join('\n   ')}`);
  if (!ok) bad++;
  say(
    ok ? 'ok  ' : 'FAIL',
    name,
    `pressed ${pressed} ms, there after ${came} ms`,
    why,
    faults.slice(mark).join(' ; ') || '',
    ok ? '' : `| ${(await words()).slice(-900)}`,
  );
  // Three in a row that didn't come: the rest would only wait.
  row = ok ? 0 : row + 1;
  if (row === 3) {
    say('STOPPED after', name);
    await browser.close();
    process.exit(1);
  }
  return ok;
}
const press = (what, last = false) => {
  const all = page
    .getByRole('button', { name: what })
    .or(page.getByRole('link', { name: what }))
    .locator('visible=true');
  return (last ? all.last() : all.first()).click({ timeout: 9000 });
};
const search = async (what) => {
  await page.keyboard.press(mac ? 'Meta+k' : 'Control+k');
  await wait(300);
  await page.keyboard.type(what, { delay: 30 });
};
const escape = async () => {
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Escape');
    await wait(250);
  }
};
const desk = () =>
  page.evaluate(() => {
    const q = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length);
    return JSON.stringify({
      at: location.pathname,
      charts: q('.summit [data-box^=chart]')
        .map((e) => /\b\d+[mhd]\b/i.exec(e.innerText)?.[0] ?? '-')
        .join(' '),
      boxes: q('.summit [data-box]').length,
      sits: sessionStorage.getItem('intafaced.next.film.sits'),
      wide: document.documentElement.scrollWidth > innerWidth,
    });
  });
const code = async (to) => {
  for (let i = 0; i < 80; i++) {
    const lines = fs.existsSync(mails) ? fs.readFileSync(mails, 'utf8').split('\n').reverse() : [];
    for (const line of lines) {
      if (!line.includes(to)) continue;
      let mail = {};
      try {
        mail = JSON.parse(line);
      } catch {
        // the whole line is looked through
      }
      const found = /\b(\d{6})\b/.exec(mail.code ?? `${mail.subject ?? ''} ${mail.text ?? line}`);
      if (found) return found[1];
    }
    await wait(500);
  }
  throw new Error('no code came');
};

await step(
  'desk',
  () => page.goto(`${front}/trade/futures?from=film&place=charts&exit=target&layout=2`),
  /have no (?:stop|auto-sell)[\s\S]*Take over this trade/,
);
say('    ', await desk());
await step('reload', () => page.reload(), /have no (?:stop|auto-sell)[\s\S]*Take over this trade/);
say('    ', await desk());
await step('the-hour', () => press(/^Take over this trade/), /What do you do/);
await step('decide', () => press(/^Close$/, true), /Do nothing/);
await step('the-difference', async () => {}, /Closing (everything )?(would have )?saved[^|]{0,30}\$/, 25_000);
await step('own-trades', () => press(/^Now with my own trades/), /public Hyperliquid address/);
await step('back-on-the-desk', () => press(/^(Open the desk|Desk)$/), /Create an account/);
say('    ', await desk());

const who = `route28-${randomBytes(4).toString('hex')}@local-test.invalid`;
await step('create-account', () => press(/^Create an account/), /Send me a code/);
await step(
  'code',
  async () => {
    await page.getByLabel('Email', { exact: true }).fill(who);
    await press(/^Send me a code$/);
  },
  /Type the code/,
);
await step(
  'account-open',
  async () => {
    await page.getByLabel('The 6 digits', { exact: true }).fill(await code(who));
    await page.getByLabel('Full name, as on your papers', { exact: true }).fill('TEST Route Walker');
    await page.getByLabel('Born: day month year', { exact: true }).fill('14061992');
    await page.getByLabel('Nationality', { exact: true }).selectOption('DE');
    await page.getByLabel('Country you live in', { exact: true }).selectOption('DE');
    await page.getByRole('radio', { name: 'No', exact: true }).check();
    await page.getByLabel('Choose a password', { exact: true }).fill(`TEST-${randomBytes(12).toString('base64url')}-9a`);
    await press(/^Open my account$/);
    await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45_000 });
  },
  /Available|Everything you have/,
  45_000,
);
await wait(6000);
say('    ', await desk(), (await words()).slice(0, 700));
if (!/^\/trade/.test(new URL(page.url()).pathname)) await step('to-the-desk', () => press(/^(Open the desk|Desk)$/), /Available/);
await step('money-is-there', async () => {}, /Available[ |]+\$?[1-9]/, 45_000);
await step('reload-signed-in', () => page.reload(), /Available[ |]+\$?[1-9]/, 45_000);
say('    ', await desk());

await step('a-sentence', () => search('long btc $500 stop 2%'), /BTC/);
await step('order-review', () => page.keyboard.press('Enter'), /Valid for|Allow trading/);
if (/Allow trading/.test(await words())) await step('allow', () => press(/^Allow trading/), /Valid for/, 30_000);
await step('order-receipt', () => page.keyboard.press('Enter'), /Receipt|accepted|filled/i, 30_000);
await escape();
await step('position', async () => {}, /Long \d+×/, 20_000);
await step('am-i-safe', () => search('Am I safe?'), /If (the|both|all|your)[^|]{0,60}(?:stop|auto-sell|auto-close)|You (would|can) lose|No\.|Yes\./, 15_000);
say('    ', (await words()).slice(-500));
await escape();
const size = page.viewportSize();
say(
  'look found',
  await sweep({ page, cdp, front, out, mac, say, until: Date.now() + 420_000 }).catch((e) => String(e.message).slice(0, 200)),
);
await page.setViewportSize(size);
await cdp.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: scale, mobile: false });
await step('back-to-the-desk', () => page.goto(`${front}/trade/futures?symbol=BTC-PERP`), /Long \d+×/, 20_000);
await step('close-review', () => press(/^Close$/, true), /Confirm|Valid for|Close (BTC|long)/, 15_000);
await step('closed', () => page.keyboard.press('Enter'), /Receipt|accepted|closed/i, 30_000);
await escape();
await step('home', () => press(/^Home$/), /Everything you have|Money/, 20_000);
say(bad ? `${bad} FAILED` : 'all ok', 'faults:', [...new Set(faults)].join(' ; ') || 'none');
await browser.close();
