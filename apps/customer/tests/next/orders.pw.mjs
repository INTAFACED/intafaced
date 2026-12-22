import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { privateKeyToAccount } from 'viem/accounts';
import { nextMailedCode, restartService, testPerson } from '../real-app/stack.mjs';
import { installTestWallet, testWalletKey } from '../real-app/test-wallet.mjs';
import { otherTraderKey, otherTraderRun, testDeposit, testVenue, traderRun, venueInfo, venueRecord } from '../real-app/venue.mjs';

// The bare page places, protects, changes and closes orders on the stack's simulated exchange, set to behave like the
// exchange we trade on: a session key signs, an order and its stop are one signed action, and a stop moves in place.
// After each step the exchange itself is asked what it holds. Every figure is TEST.
const SYMBOL = 'ETH-PERP';
const PAGE = process.env.NEXT_PAGE ?? '/?front=next';
const OUT = process.env.NEXT_PROOFS;

test.describe.configure({ mode: 'serial' });
let context;
let page;
let owner;
let chainId;
const key = testWalletKey();

const control = async (path, body = {}) => {
  const answer = await testVenue(path, { symbol: SYMBOL, ...body });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const price = async (at) => {
  await control('/test/set-mark', { price: at });
  await control('/test/ladder-mid', { price: at });
};
const trim = (v) =>
  v == null
    ? v
    : String(v)
        .replace(/(\.\d*?)0+$/, '$1')
        .replace(/\.$/, '');

/** What the exchange holds for this wallet, read from the exchange and not from the app. */
async function held() {
  const [positions, orders, fills] = await Promise.all([
    venueRecord(owner, '/positions'),
    venueRecord(owner, '/open-orders'),
    venueRecord(owner, '/fills', { since: '2020-01-01T00:00:00.000Z' }),
  ]);
  const mine = orders.value.filter((o) => o.symbol === SYMBOL);
  return {
    position: positions.value.filter((p) => p.symbol === SYMBOL).map((p) => `${p.side} ${trim(p.size)}`)[0] ?? 'none',
    stops: mine
      .filter((o) => o.trigger)
      .map((o) => `${o.trigger.role} ${trim(o.trigger.price)} for ${trim(o.remaining)}${o.waitsForEntry ? ' (waits)' : ''}`)
      .sort(),
    entries: mine.filter((o) => !o.trigger).map((o) => `${o.side} ${trim(o.remaining)} of ${trim(o.amount)} at ${trim(o.price)}`),
    orders: new Set(fills.value.filter((f) => f.symbol === SYMBOL).map((f) => f.venueClientOrderId)).size,
  };
}
const note = async (label) => {
  const now = await held();
  const line = `${label} | position: ${now.position} | stops: ${now.stops.join(', ') || 'none'} | resting: ${now.entries.join(', ') || 'none'} | orders filled so far: ${now.orders}`;
  console.log(line);
  if (OUT) appendFileSync(OUT, `${line}\n`);
  return now;
};
const settles = (want, message) => expect.poll(held, { message, timeout: 90_000 }).toMatchObject(want);

const field = (on, name) => on.getByLabel(name, { exact: true });
async function fill(on, { side = 'long', kind = 'market', unit = 'base', amount, at, stop = '', target = '' }) {
  await field(on, 'side').selectOption(side);
  await field(on, 'kind').selectOption(kind);
  await field(on, 'in').selectOption(unit);
  await field(on, 'amount').fill(amount);
  if (kind === 'limit') await field(on, 'price').fill(at);
  await field(on, 'stop').fill(stop);
  await field(on, 'target').fill(target);
}
const words = (on) => on.getByTestId('review-words');
async function review(on, press) {
  // A review sends nothing. When a slow service gave none, the page says so and the person asks again.
  for (let tries = 1; tries <= 6; tries++) {
    await press();
    await expect(words(on)).not.toHaveText('reviewing', { timeout: 90_000 });
    if (!/next\.unreachable|venue_down|next\.uncertain/.test(await words(on).textContent())) break;
  }
  await expect(on.getByRole('button', { name: 'Send', exact: true }), await words(on).textContent()).toBeVisible();
  console.log(`  review: ${await words(on).textContent()}`);
}
const open = (on, draft) =>
  review(on, async () => {
    await fill(on, draft);
    await on.getByRole('button', { name: 'Review', exact: true }).click();
  });
const row = (on, name) => review(on, () => on.getByTestId('positions').getByRole('button', { name, exact: true }).click());
const send = (on) => on.getByRole('button', { name: 'Send', exact: true }).click();
async function answered(on, result) {
  const outcome = on.getByTestId('outcome');
  await expect(outcome).not.toHaveAttribute('data-result', '', { timeout: 120_000 });
  const said = await outcome.textContent();
  console.log(`  answer: ${said}`);
  await expect(outcome, said).toHaveAttribute('data-result', result);
  return said;
}
async function allow(on, only) {
  await expect(on.getByTestId('allowed')).toContainText('missing:', { timeout: 90_000 });
  for (const what of only ?? ['trading', 'fee', 'stops']) {
    const button = on.getByRole('button', { name: `Allow ${what}`, exact: true });
    // A service that is too slow to answer refuses the permission, and the page says so. The person presses again.
    await expect(async () => {
      if (await button.count()) await button.click();
      await expect(button).toHaveCount(0, { timeout: 30_000 });
    }).toPass({ timeout: 240_000 });
  }
  if (!only) await expect(on.getByTestId('allowed')).toHaveText('missing: nothing', { timeout: 90_000 });
}
async function ready(on) {
  await expect(on.getByTestId('who')).toHaveText('person', { timeout: 90_000 });
  const connect = on.getByRole('button', { name: 'Connect TEST Wallet', exact: true });
  await expect(connect.or(on.getByTestId('wallet').filter({ hasText: owner }))).toBeVisible({ timeout: 90_000 });
  if (await connect.count()) await connect.click();
  await expect(on.getByTestId('wallet')).toHaveText(owner);
}
const fund = async (address, amount = '3000') =>
  expect(await testDeposit(address, 'USDC', amount, `${chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);

/** Back to nothing held and nothing resting, through the page itself. */
async function flat(on) {
  if ((await held()).position !== 'none') {
    await row(on, 'Close all');
    await send(on);
    await answered(on, 'accepted');
  }
  await settles({ position: 'none', stops: [], entries: [] }, 'nothing is left');
}

/** A TEST account by the sign-up's own calls, without drawing the old front. A crowded machine can be too slow for one try. */
async function signUp() {
  const origin = new URL(test.info().project.use.baseURL).origin;
  const call = async (procedure, data) => {
    const answer = await context.request.post(`${origin}/api/identity/trpc/${procedure}`, { data, headers: { origin }, timeout: 60_000 });
    if (!answer.ok()) throw new Error(`${procedure}: ${answer.status()} ${(await answer.text()).slice(0, 300)}`);
    return (await answer.json()).result.data;
  };
  for (let tries = 1; ; tries++) {
    const { email, handle, password } = testPerson('nxt');
    try {
      const { flowId } = await call('auth.loginCodeRequest', { identifier: email });
      const opened = await call('auth.loginWithCode', { flowId, code: await nextMailedCode(email) });
      const about = { country: 'DE', usPerson: false, dateOfBirth: '1990-05-01', accountType: 'individual', legalName: 'TEST Person' };
      await call('auth.signUpFinish', { flowId: opened.flowId, ticket: opened.ticket, email, handle, password, ...about });
      return;
    } catch (error) {
      console.log(`  sign-up, try ${tries}: ${error.message.slice(0, 200)}`);
      if (tries === 5) throw error;
    }
  }
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  ({ chainId } = await venueInfo());
  await control('/test/switches', { exitsWithEntry: true, tradesSignedBy: 'session_key', movesTriggersInPlace: true });
  // svc-trade reads what its exchange can do once, as it starts. NEXT_STACK_SET: that was done by hand, before this run.
  if (!process.env.NEXT_STACK_SET) await restartService('trade');
  await price('3000');
  context = await browser.newContext();
  // Chromium drops every open request whenever the machine's own network changes, as other work on it makes it do all the
  // time. Node carries them instead, so that the only cut connection here is the one a test cuts.
  await context.route('**/*', async (route) => {
    try {
      await route.fulfill({ response: await route.fetch({ timeout: 60_000, maxRedirects: 0 }) });
    } catch {
      await route.abort('connectionreset').catch(() => undefined);
    }
  });
  page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && console.log(`  page: ${m.text().slice(0, 300)}`));
  page.on('pageerror', (e) => console.log(`  page error: ${e.message.slice(0, 300)}`));
  const wallet = await installTestWallet(page, { chainId, privateKey: key });
  owner = wallet.address.toLowerCase();
  await fund(owner);
  // The new page can't set leverage yet, and this exchange starts an account without any.
  await traderRun(privateKeyToAccount(key), { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 50_000, marginMode: 'isolated' });
  await signUp();
  await page.goto(PAGE);
  await ready(page);
  await allow(page);
});
test.afterAll(async () => {
  if (!process.env.NEXT_STACK_SET)
    await testVenue('/test/switches', { exitsWithEntry: false, tradesSignedBy: null, movesTriggersInPlace: false }).catch(() => undefined);
  await context?.close();
});

test('1 a market order with its stop', async () => {
  test.setTimeout(420_000);
  await open(page, { amount: '0.5', stop: '2900', target: '3200' });
  await send(page);
  expect(await answered(page, 'accepted')).toContain('its stop stands');
  await settles({ position: 'long 0.5', stops: ['stop_loss 2900 for 0.5', 'take_profit 3200 for 0.5'], entries: [], orders: 1 });
  await note('1 market order with a stop');
});

test('3 the stop moves', async () => {
  test.setTimeout(420_000);
  await field(page, 'move stop to').fill('2950');
  await row(page, 'Move stop');
  await send(page);
  await answered(page, 'accepted');
  await settles({ position: 'long 0.5', stops: ['stop_loss 2950 for 0.5', 'take_profit 3200 for 0.5'], orders: 1 });
  await note('3 move the stop');
});

test('4 closing half keeps the stop', async () => {
  test.setTimeout(420_000);
  await row(page, 'Close half');
  await send(page);
  await answered(page, 'accepted');
  await settles({ position: 'long 0.25', orders: 2 });
  const now = await note('4 close half');
  expect(now.stops.some((one) => one.startsWith('stop_loss 2950'))).toBe(true);
});

test('5 closing the rest leaves nothing behind', async () => {
  test.setTimeout(420_000);
  await row(page, 'Close all');
  await send(page);
  await answered(page, 'accepted');
  await settles({ position: 'none', stops: [], entries: [], orders: 3 });
  await note('5 close the rest');
});

test('6 pressing twice is one order', async () => {
  test.setTimeout(420_000);
  const before = (await held()).orders;
  await open(page, { amount: '0.2', stop: '2900' });
  await page.getByRole('button', { name: 'Send', exact: true }).dblclick();
  await send(page).catch(() => undefined);
  await answered(page, 'accepted');
  await settles({ position: 'long 0.2', stops: ['stop_loss 2900 for 0.2'], orders: before + 1 });
  await note('6 press twice');
  await flat(page);
});

test('7 two tabs are one order', async () => {
  test.setTimeout(480_000);
  const second = await context.newPage();
  await installTestWallet(second, { chainId, privateKey: key });
  await second.goto(PAGE);
  await ready(second);
  await allow(second);
  const before = (await held()).orders;
  await open(page, { amount: '0.2', stop: '2900' });
  await open(second, { amount: '0.2', stop: '2900' });
  await Promise.all([send(page), send(second)]);
  const results = await Promise.all(
    [page, second].map(async (on) => {
      await expect(on.getByTestId('outcome')).not.toHaveAttribute('data-result', '', { timeout: 120_000 });
      console.log(`  answer: ${await on.getByTestId('outcome').textContent()}`);
      return on.getByTestId('outcome').getAttribute('data-result');
    }),
  );
  expect(results.sort()).toEqual(['accepted', 'refused']);
  await settles({ position: 'long 0.2', stops: ['stop_loss 2900 for 0.2'], orders: before + 1 });
  await note('7 send from two tabs');
  await second.close();
  await flat(page);
});

test('2 a limit order with its stop that fills in part, and again with the page closed', async () => {
  test.setTimeout(600_000);
  await open(page, { kind: 'limit', at: '2990', amount: '0.6', stop: '2850' });
  await send(page);
  await answered(page, 'accepted');
  await note('2a limit with a stop, nothing filled');
  const name = `next-seller-${randomBytes(4).toString('hex')}`;
  const seller = otherTraderKey(name).address.toLowerCase();
  await fund(seller);
  await otherTraderRun(name, { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 50_000, marginMode: 'isolated' });
  const sell = (amount) =>
    otherTraderRun(name, {
      kind: 'place_order',
      symbol: SYMBOL,
      side: 'sell',
      type: 'limit',
      amount,
      price: '2990',
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${seller}:${name}:${amount}`,
    });
  await control('/test/pull-ladder', { side: 'bid' });
  const covered = async (size, label) => {
    await expect
      .poll(
        async () => {
          const now = await held();
          const armed = now.stops.filter((s) => s.startsWith('stop_loss') && !s.includes('waits'));
          return { position: now.position, covers: trim(armed.reduce((n, s) => n + Number(/for ([\d.]+)/.exec(s)[1]), 0).toFixed(6)) };
        },
        { message: 'each filled part has its stop', timeout: 120_000 },
      )
      .toEqual({ position: `long ${size}`, covers: size });
    await note(label);
  };
  await sell('0.2');
  await covered('0.2', '2b filled 0.2 of 0.6');
  await page.goto('about:blank');
  await sell('0.1');
  await covered('0.3', '2c filled 0.3 of 0.6, with the page closed');
  await page.goto(PAGE);
  await ready(page);
  await allow(page);
  await price('3000');
  await review(page, () =>
    page.getByTestId('orders').locator('li').filter({ hasText: 'buy at' }).getByRole('button', { name: 'Cancel', exact: true }).click(),
  );
  await send(page);
  await answered(page, 'accepted');
  await settles({ position: 'long 0.3', entries: [] });
  await note('2d the rest cancelled');
  await flat(page);
});

/** The connection dies while sending: before our service hears it, or on the way back. */
const cut = {
  before: (route) => route.abort('connectionreset'),
  after: async (route) => {
    await route.fetch();
    await route.abort('connectionreset');
  },
};
for (const [when, says] of [
  ['before', /never reached the exchange/],
  ['after', /did reach the exchange/],
]) {
  test(`8 the connection is cut ${when} our service gets the order, the page is reloaded, and it finds out`, async () => {
    test.setTimeout(600_000);
    const before = (await held()).orders;
    await open(page, { amount: '0.2', stop: '2900' });
    await context.route('**/venue/submit', cut[when]);
    // the way to ask is down too, so that the reload happens while nobody knows
    await context.route(/venueAction\.settle|by-client-id/, (route) => route.abort('connectionreset'));
    await send(page);
    await answered(page, 'unanswered');
    await page.reload();
    await ready(page);
    await expect(page.getByTestId('holds')).toContainText("Don't send it again");
    await note(`8 cut ${when}: reloaded, and nobody knows yet`);
    await allow(page);
    // while it is held, the same market takes nothing new
    await fill(page, { amount: '0.2', stop: '2900' });
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    await expect(words(page)).toContainText('[next.held]', { timeout: 90_000 });
    console.log(`  held: ${await words(page).textContent()}`);
    await context.unroute('**/venue/submit');
    await context.unroute(/venueAction\.settle|by-client-id/);
    await expect(page.getByTestId('holds')).toHaveText('', { timeout: 120_000 });
    await expect(page.getByTestId('told').locator('li').first()).toContainText(says);
    console.log(`  told: ${await page.getByTestId('told').locator('li').first().textContent()}`);
    if (when === 'before') await settles({ position: 'none', orders: before });
    else await settles({ position: 'long 0.2', stops: ['stop_loss 2900 for 0.2'], orders: before + 1 });
    await note(`8 cut ${when}: found out`);
    if (when === 'after') await flat(page);
  });
}
