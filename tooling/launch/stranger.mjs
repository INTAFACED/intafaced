// A stranger on launch day, in a real browser at the public address: signs up, signs in on a second device, connects a wallet,
// trades, closes and withdraws. Each step says how far they got; a step that fails leaves a picture and what the page said.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { MARKET, Person, deposit, onRecord, post, sixDigits } from './person.mjs';
import { SITE } from './settings.mjs';
import { ROOT, exchange, pause, run } from './stack.mjs';

const { chromium } = createRequire(import.meta.url)('@playwright/test');
const walks = new URL('../../apps/customer/tests/real-app/', import.meta.url);
const PICTURES = `${ROOT}/launch-pictures`;
const wait = { timeout: 30_000 };

async function signUp(page, person) {
  await page.goto(`${SITE}/`);
  const join = page
    .getByRole('button', { name: /create (an |your )?account|join|sign up|get started/i })
    .or(page.getByRole('link', { name: /create (an |your )?account|join|sign up|get started/i }));
  await join
    .first()
    .click({ timeout: 15_000 })
    .catch(() => page.goto(`${SITE}/register`));
  await page.getByLabel('Email', { exact: true }).fill(person.email, wait);
  await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
  await page.getByLabel('The 6 digits', { exact: true }).fill((await post(person.email)).code, wait);
  await page.locator('input[name="legal name"]').fill('Rehearsal Person', wait);
  await page.locator('input[name="born"]').fill('01 05 1990');
  await page.locator('select[name="nationality"]').selectOption('DE');
  await page.locator('select[name="country"]').selectOption('DE');
  await page.getByRole('radio', { name: 'No', exact: true }).check({ force: true });
  await page.getByLabel('Choose a password', { exact: true }).fill(person.password);
  await page.getByRole('button', { name: 'Open my account', exact: true }).click();
  await page.waitForURL((url) => !/register|login/.test(url.pathname), wait);
}

async function secondDevice(browser, person, front) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${SITE}/login`);
  const { count } = await post(person.email);
  await page.getByLabel('Email, phone or handle').fill(person.email, wait);
  await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
  await page.getByLabel('The 6 digits', { exact: true }).fill((await post(person.email, count)).code, wait);
  // A browser this account never used may be asked for one more code.
  await page.waitForURL((url) => !/login/.test(url.pathname), wait);
  await front.expectFront(page, 'next');
  return page;
}

/** Runs the walk and returns how far it got. `note` and `fail` write the report. */
export async function stranger({ note, fail }) {
  mkdirSync(PICTURES, { recursive: true });
  const front = await import(new URL('next-front.mjs', walks).href);
  const { installTestWallet } = await import(new URL('test-wallet.mjs', walks).href);
  const { enrolOnAccount } = await import(new URL('next-authenticator.mjs', walks).href);
  // The browser trusts the rehearsal's own authority from a home of its own, never the machine's.
  const home = `${ROOT}/.env.d`;
  mkdirSync(`${home}/.pki/nssdb`, { recursive: true });
  run('certutil', ['-N', '--empty-password', '-d', `sql:${home}/.pki/nssdb`]);
  run('certutil', ['-A', '-t', 'C,,', '-n', 'rehearsal', '-i', `${home}/ca.pem`, '-d', `sql:${home}/.pki/nssdb`]);
  const browser = await chromium.launch({ channel: 'chrome', env: { ...process.env, HOME: home } });
  const person = new Person(`stranger${randomBytes(3).toString('hex')}`);
  let page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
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

  await step('signs up at the public address', () => signUp(page, person));
  await step('signs in on a second device', async () => {
    const other = await secondDevice(browser, person, front);
    await other.screenshot({ path: `${PICTURES}/second-device.png` });
    await other.context().close();
  });
  await step('connects a wallet and may trade', async () => {
    await deposit(person.owner, '1000');
    await page.goto(`${SITE}/trade/futures`);
    await front.expectFront(page, 'next');
    await front.readyToTrade(page);
  });
  await step('buys with a stop', async () => {
    await front.fillTicket(page, { market: MARKET, side: 'long', size: '0.01', stop: '58000' });
    const { sends, words } = await front.review(front.theTrade(page));
    if (!sends) throw new Error(`the review says: ${words}`);
    await front.send(front.theTrade(page));
    const { result, words: said } = await front.answer(front.theTrade(page));
    if (result !== 'accepted') throw new Error(said);
    await until(holds, 'long 0.01', 'the exchange holds');
  });
  await step('closes it', async () => {
    const close = front.closeAll(page, MARKET);
    const { sends, words } = await front.review(close);
    if (!sends) throw new Error(`the review says: ${words}`);
    await front.send(close);
    await until(holds, '', 'the exchange holds');
    await until(async () => (await onRecord(person.owner, '/open-orders')).length, 0, 'orders left at the exchange');
  });
  await step('withdraws to their own wallet', async () => {
    const auth = await enrolOnAccount(page, sixDigits);
    const free = async () => (await onRecord(person.owner, '/balances')).find((one) => one.asset === 'USDC').free;
    const before = await free();
    await page.goto(`${SITE}/money`);
    await front.expectFront(page, 'next');
    const pick = (name, where) =>
      page.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click(wait);
    const from = page.getByRole('radiogroup', { name: 'From' });
    await from.or(front.walletPress(page)).first().waitFor(wait);
    if (!(await from.isVisible())) await front.openWallet(page);
    await pick('From', 'Trading');
    await pick('To', 'Your wallet');
    await page.getByRole('textbox', { name: /^Amount/ }).fill('11');
    await page.getByRole('button', { name: /^Review\b/ }).click(wait);
    for (const risk of await page.getByRole('checkbox').all()) await risk.check();
    await page.getByRole('button', { name: /^Hold to move/ }).click({ delay: 1200, ...wait });
    // An authenticator's code works once, and this one was just used to turn it on.
    await pause(Math.max(0, (auth.step + 1) * 30_000 - Date.now()) + 500);
    await page.getByRole('textbox', { name: 'The six digits from your authenticator' }).fill(sixDigits(auth.secret), wait);
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    const paid = (text) => BigInt(text.split('.')[0]) * 10n ** 18n + BigInt((text.split('.')[1] ?? '').padEnd(18, '0'));
    await until(async () => String(paid(before) - paid(await free())), String(11n * 10n ** 18n), 'the exchange let go of');
  });
  await browser.close();
  return { reached, person };
}
