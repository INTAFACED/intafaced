// A stranger on launch day, in a real browser at the public address: signs up, signs in on a second device, connects a wallet,
// trades, closes and withdraws. Each step says how far they got; a step that fails leaves a picture and what the page said.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { totpNow } from '../scripts/local-founder-seed.mjs';
import { headlessChromiumArgs } from '../uiproof/playwright-browsers.mjs';
import { keep } from './logs.mjs';
import { MARKET, Person, deposit, onRecord, opensWithLeverage, post } from './person.mjs';
import { OUTSIDE, SITE } from './settings.mjs';
import { ROOT, exchange, pause, run } from './stack.mjs';

const { chromium } = createRequire(import.meta.url)('@playwright/test');
const walks = new URL('../../apps/customer/tests/real-app/', import.meta.url);
const PICTURES = `${ROOT}/launch-pictures`;
const wait = { timeout: 30_000 };

async function signUp(page, person) {
  await page.goto(`${SITE}/`);
  // Whoever is new finds two doors, and both let them look first. This walk is about their account.
  await page.getByText('I’m new', { exact: true }).first().waitFor(wait);
  await page.goto(`${SITE}/register`);
  await page.getByLabel('Email', { exact: true }).fill(person.email, wait);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('6-digit code', { exact: true }).fill((await post(person.email)).code, wait);
  await page.locator('input[name="legal name"]').fill('Rehearsal Person', wait);
  await page.locator('input[name="born"]').fill('01 05 1990');
  await page.locator('select[name="nationality"]').selectOption('DE');
  await page.locator('select[name="country"]').selectOption('DE');
  await page.getByRole('radio', { name: 'No', exact: true }).check({ force: true });
  await page.getByRole('button', { name: 'Choose a password', exact: true }).click();
  await page.getByLabel('Choose a password', { exact: true }).fill(person.password);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForURL((url) => !/register|login/.test(url.pathname), wait);
}

async function secondDevice(page, person, front) {
  await page.goto(`${SITE}/login`);
  let { count } = await post(person.email);
  const next = async () => {
    const mail = await post(person.email, count);
    count = mail.count;
    return mail.code;
  };
  await page.getByLabel('Email, phone or handle').fill(person.email, wait);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('6-digit code', { exact: true }).fill(await next(), wait);
  // A browser this account never used is asked for one more code.
  const inside = page.waitForURL((url) => !/login/.test(url.pathname), { timeout: 60_000 });
  await Promise.race([
    inside,
    page
      .getByRole('heading', { name: 'Verify this browser' })
      .waitFor(wait)
      .then(async () => page.getByLabel('6-digit code', { exact: true }).fill(await next(), wait)),
  ]).catch(() => {});
  await inside;
  await front.expectFront(page, 'next');
}

/** What the page asks while `act` runs and for `ms` after it. */
async function askedDuring(page, act, ms) {
  const asked = [];
  const hear = (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/') && !url.pathname.endsWith('stream') && request.method() === 'GET')
      asked.push(url.pathname + url.search);
  };
  page.on('request', hear);
  await act();
  await pause(ms);
  page.off('request', hear);
  return asked;
}

/** What the open desk asks by itself in a minute, and what it keeps open. */
async function minuteAtTheDesk(page, owner) {
  const desk = { owner, ms: 60_000, calls: [], bytes: {}, streams: [], sockets: [] };
  const from = Date.now();
  let settled = false;
  page.on('websocket', (socket) => {
    const one = { url: socket.url(), sent: [] };
    desk.sockets.push(one);
    socket.on('framesent', ({ payload }) => one.sent.push(String(payload)));
  });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith('/api/') || request.method() !== 'GET') return;
    const path = url.pathname + url.search;
    if (url.pathname.endsWith('stream')) desk.streams.push(path);
    else if (settled) desk.calls.push({ at: Date.now() - from, path });
  });
  page.on('requestfinished', async (request) => {
    const { pathname } = new URL(request.url());
    if (!settled || !pathname.startsWith('/api/')) return;
    const { responseBodySize } = await request.sizes().catch(() => ({ responseBodySize: 0 }));
    desk.bytes[pathname] = (desk.bytes[pathname] ?? 0) + responseBodySize;
  });
  // Loaded again so that what stays open is seen being opened; what only a first load asks doesn't count.
  await page.reload();
  await pause(15_000);
  settled = true;
  desk.sockets = desk.sockets.map(({ url, sent }) => ({ url, sent: [...sent] }));
  const start = Date.now() - from;
  await pause(desk.ms);
  return { ...desk, calls: desk.calls.map((one) => ({ ...one, at: one.at - start })) };
}

/**
 * Runs the walk and returns how far it got; `note` and `fail` write the report. With `stay` they don't close, and what their
 * desk asks in a minute comes back. With `stay: 'open'` they then look at Home and go back to the desk, and come back with what that and
 * their order asked, and with the page still open.
 */
export async function stranger({ note, fail, stay = false }) {
  mkdirSync(PICTURES, { recursive: true });
  const front = await import(new URL('next-front.mjs', walks).href);
  const { installTestWallet } = await import(new URL('test-wallet.mjs', walks).href);
  const { enrolOnAccount } = await import(new URL('next-authenticator.mjs', walks).href);
  // The browser trusts the rehearsal's own authority from a home of its own, never the machine's.
  const home = `${OUTSIDE}/browser`;
  mkdirSync(`${home}/.pki/nssdb`, { recursive: true });
  run('certutil', ['-N', '--empty-password', '-d', `sql:${home}/.pki/nssdb`]);
  run('certutil', ['-A', '-t', 'C,,', '-n', 'rehearsal', '-i', `${OUTSIDE}/ca.pem`, '-d', `sql:${home}/.pki/nssdb`]);
  const browser = await chromium.launch({
    channel: 'chrome',
    args: headlessChromiumArgs(),
    env: { ...process.env, HOME: home },
  });
  const person = new Person(`stranger${randomBytes(3).toString('hex')}`);
  let page = await (await browser.newContext({ baseURL: SITE, viewport: { width: 1440, height: 900 } })).newPage();
  const { chainId } = await exchange('/venue');
  await installTestWallet(page, { chainId, privateKey: person.key });
  const troubles = [];
  page.on('response', (res) => res.status() >= 400 && troubles.push(`${res.status()} ${new URL(res.url()).pathname}`));
  page.on('pageerror', (err) => troubles.push(`page error: ${err.message.slice(0, 200)}`));
  let reached = 0;
  let stopped = false;
  const step = async (words, act, { alone = false } = {}) => {
    if (stopped && !alone) return;
    const from = Date.now();
    troubles.length = 0;
    try {
      await act();
      reached += 1;
      note(`the stranger ${words} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
    } catch (err) {
      stopped = true;
      fail(
        `the stranger can't get on where they ${words.replace(/s\b/, '')}: ${err.message.split('\n').slice(0, 6).join(' ').slice(0, 700)}`,
      );
      const said = await page
        .locator('body')
        .innerText()
        .catch(() => '');
      console.log(
        `the page at ${page.url()} says:\n${said.slice(0, 2500)}\nand these calls failed: ${[...new Set(troubles)].slice(0, 25).join(', ')}`,
      );
    }
    await pause(1_500); // until the page is drawn
    await page
      .screenshot({ path: `${PICTURES}/${String(reached).padStart(2, '0')}-${words.replace(/[^a-z]+/gi, '-').slice(0, 40)}.png` })
      .catch(() => {});
  };
  const holds = async () => (await onRecord(person.owner, '/positions')).map((one) => `${one.side} ${one.size}`).join();
  const until = async (read, wanted, words) => {
    let got;
    for (let tries = 0; tries < 60; tries += 1, await pause(500)) if ((got = await read()) === wanted) return;
    throw new Error(`${words}: ${got} instead of ${wanted}`);
  };

  let afterPress = [];

  await step('signs up at the public address', () => signUp(page, person));
  const first = page;
  page = await (await browser.newContext({ baseURL: SITE, viewport: { width: 1440, height: 900 } })).newPage();
  await step('signs in on a second device', () => secondDevice(page, person, front));
  await page.context().close();
  page = first;
  await step('connects a wallet and may trade', async () => {
    await deposit(person.owner, '1000');
    await opensWithLeverage(person);
    await page.goto(`${SITE}/trade/futures`);
    await front.expectFront(page, 'next');
    await front.readyToTrade(page);
  });
  await step('buys with a stop', async () => {
    await front.fillTicket(page, { market: MARKET, side: 'long', size: '0.01', stop: '58000' });
    const { sends, words } = await front.review(front.theTrade(page));
    if (!sends) throw new Error(`the review says: ${words}`);
    const press = () => front.send(front.theTrade(page));
    // Heard beside the answer, which may leave the screen by itself.
    const asked = stay === 'open' ? askedDuring(page, press, 5_000) : press().then(() => []);
    const { result, words: said } = await front.answer(front.theTrade(page));
    if (result !== 'accepted') throw new Error(said);
    afterPress = await asked;
    await until(holds, 'long 0.01', 'the exchange holds');
  });
  if (stay) {
    const desk = stopped ? {} : await minuteAtTheDesk(page, person.owner);
    if (stay !== 'open' || stopped) {
      await browser.close();
      return desk;
    }
    desk.afterPress = afterPress;
    desk.atHome = await askedDuring(page, () => page.goto(`${SITE}/`), 15_000);
    await page.goto(`${SITE}/trade/futures`);
    await front.expectFront(page, 'next');
    return { desk, page, browser, person, pictures: PICTURES };
  }
  await step('closes it', async () => {
    const close = front.closeAll(page, MARKET);
    const { sends, words } = await front.review(close);
    if (!sends) throw new Error(`the review says: ${words}`);
    await front.send(close);
    await until(holds, '', 'the exchange holds');
    await until(async () => (await onRecord(person.owner, '/open-orders')).length, 0, 'orders left at the exchange');
  });
  await step('withdraws to their own wallet', async () => {
    const auth = await enrolOnAccount(page, totpNow);
    keep('the secret of an authenticator', auth.secret);
    const free = async () => (await onRecord(person.owner, '/balances')).find((one) => one.asset === 'USDC').free;
    const before = await free();
    await page.goto(`${SITE}/money`);
    await front.expectFront(page, 'next');
    const pick = (name, where) =>
      page.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click(wait);
    const from = page.getByRole('radiogroup', { name: 'From' });
    await from.or(front.walletPress(page)).first().waitFor(wait);
    if (!(await from.isVisible())) await front.openWallet(page);
    // With no chain the wallet is unread. Only a known empty wallet starts on Add money.
    await page.getByRole('tab', { name: 'Move', exact: true, selected: true }).waitFor(wait);
    await pick('From', 'Trading');
    await pick('To', 'Your wallet');
    await page.getByRole('textbox', { name: /^Amount/ }).fill('11');
    await page.getByRole('button', { name: /^Review\b/ }).click(wait);
    await page.getByRole('heading', { name: 'Withdraw to your wallet', exact: true }).waitFor(wait);
    for (const risk of await page.getByRole('checkbox').all()) await risk.check();
    await page.getByRole('button', { name: /^Hold to withdraw \$11\.00\b/ }).click({ delay: 1200, ...wait });
    // An authenticator's code works once, and this one was just used to turn it on.
    await pause(Math.max(0, (auth.step + 1) * 30_000 - Date.now()) + 500);
    await page.getByRole('textbox', { name: 'The six digits from your authenticator' }).fill(totpNow(auth.secret), wait);
    const [submitted] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/venue/submit') && r.request().method() === 'POST', wait),
      page.getByRole('button', { name: 'Confirm', exact: true }).click(),
    ]);
    const { outcome } = await submitted.json();
    if (!submitted.ok() || !outcome?.definite || !outcome.accepted || !outcome.venueRef)
      throw new Error('the exchange did not confirm the withdrawal');
    const paid = (text) => BigInt(text.split('.')[0]) * 10n ** 18n + BigInt((text.split('.')[1] ?? '').padEnd(18, '0'));
    await until(async () => String(paid(before) - paid(await free())), String(11n * 10n ** 18n), 'the exchange let go of');
    const w = await onRecord(person.owner, '/withdrawal', { nonce: outcome.venueRef });
    if (
      w?.nonce !== outcome.venueRef ||
      w.destination !== person.owner ||
      w.asset !== 'USDC' ||
      !['pending', 'done'].includes(w.status) ||
      !w.fee.known ||
      !w.networkFee.known ||
      paid(w.amount) !== paid('10') ||
      paid(w.fee.value) !== paid('1') ||
      paid(w.networkFee.value) !== paid('0.25')
    )
      throw new Error('the exchange record does not match the reviewed withdrawal');
    note(`the exchange recorded the withdrawal to the connected wallet (${w.status}) with both fees and the exact debit`);
  });
  for (const context of browser.contexts())
    for (const { name, value } of await context.cookies()) if (value.length >= 16) keep(`the cookie ${name}`, value);
  await browser.close();
  return { reached, person };
}
