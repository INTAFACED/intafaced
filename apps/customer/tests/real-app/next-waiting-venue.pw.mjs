// World: book, restart
import { test, expect } from './journey.mjs';
import { retryAlone } from './gathered.mjs';
import { ASKS, asksFor, CHOOSE, chooseWallet, expectFront, givenBy, openToTrade } from './next-front.mjs';
import { api, toUnits } from './stack.mjs';
import { venueRecord } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';

const run = nextVenue('waiting');
const wait = { timeout: 30_000 };
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const markets = async (page) => {
  await tab(page, 'Markets').click(wait);
  await page
    .getByRole('listbox', { name: 'Markets' })
    .getByRole('option', { name: /\bBTC\b/ })
    .click(wait);
};
async function approvals(page) {
  const review = button(page, /^Review\b/);
  // One question: "is it enabled" waits for a button that is there, and Review can become "Allow trading" after "is it visible".
  const ready = page.getByRole('button', { name: /^Review\b/, disabled: false });
  const granted = new Set();
  for (let i = 0; i <= ASKS.length; i++) {
    let found;
    await expect
      .poll(async () => {
        if (await ready.isVisible()) return true;
        for (const name of ASKS) {
          const choice = page.getByRole('button', { name: asksFor(name), disabled: false });
          if (await choice.isVisible()) {
            found = { name, choice };
            return true;
          }
        }
        return false;
      }, wait)
      .toBe(true);
    if (!found) return review;
    expect(granted.has(found.name), 'permission asked once: ' + found.name).toBe(false);
    const words = await found.choice.innerText();
    await found.choice.click();
    if (found.name === CHOOSE) await chooseWallet(page);
    // The original button stays on screen until the wallet answers. Wait for that answer before reading the next step.
    await expect(page.getByRole('button', { name: asksFor(found.name) })).toBeHidden(wait);
    for (const one of givenBy(found.name, words)) granted.add(one);
  }
  throw new Error('Review never became available');
}

// Catches the order list naming the wrong price or a retry reserving the same dollars twice.
test('J-cex-spot-02 #1 a waiting buy has the reviewed size, price and client id, even on a second delivery', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  const { privateKey, owner } = await wallet('BTC-PERP');
  await openToTrade(page, who, privateKey);
  await page.goto('/trade');
  await expectFront(page, 'next');
  await markets(page);
  await button(page.getByRole('navigation', { name: 'What you can do' }), 'Buy').click();
  await tab(page, 'At a price').click();
  await page.getByRole('textbox', { name: /^At or below/ }).fill('54000');
  const spend = page.getByRole('textbox', { name: /^You pay/ });
  await spend.fill('200');
  const review = await approvals(page);
  const read = async (path) => (await venueRecord(owner, path)).value;
  const orders = () => read('/open-orders');
  const dollars = async () => {
    const entry = (await read('/balances')).find((b) => b.asset === 'USDC');
    return { free: toUnits(entry.free), locked: toUnits(entry.locked) };
  };
  const initial = { free: toUnits(START), locked: 0n };
  expect(await dollars()).toEqual(initial);
  const calls = doorCalls(page);
  await spend.fill('1080');
  const refused = page.getByText('This needs $1,080.00, and you have $1,000.00 to buy with.', { exact: true });
  await expect(refused).toBeVisible(wait);
  await expect(review).toBeDisabled();
  expect(calls.of('prepare').length + calls.of('submit').length).toBe(0);
  expect(await orders()).toEqual([]);
  expect(await dollars()).toEqual(initial);
  await spend.fill('200');
  await expect(refused).toBeHidden();
  await expect(review).toBeEnabled(wait);
  let prepared, original;
  page.on('response', async (r) => {
    if (r.url().endsWith('/api/v1/venue/prepare') && r.ok()) {
      original = r.request();
      prepared = (await r.json()).prepared;
    }
  });
  await review.click();
  const hold = button(page, /^Hold to buy .*BTC/i);
  await expect(hold).toBeEnabled(wait);
  const named = page.getByText('Size', { exact: true }).locator('..').locator('b');
  await expect(named).toHaveText(/^[0-9.]+ BTC$/);
  const size = (await named.innerText()).split(' ')[0];
  expect(toUnits(size)).toBeGreaterThan(0n);
  expect(toUnits(size) * 54000n).toBeLessThanOrEqual(toUnits('200'));
  await expect(
    page
      .getByText(/^(At this price or better|Price you get)$/)
      .locator('..')
      .locator('b'),
  ).toHaveText(/^54,000(?:\.0+)?$/);
  expect(calls.of('submit').length).toBe(0);
  expect(await orders()).toEqual([]);
  await hold.click({ delay: 1200 });
  await expect.poll(orders, wait).toHaveLength(1);
  const [order] = await orders();
  expect(order).toMatchObject({ symbol: 'BTC-USDC', side: 'buy', type: 'limit', status: 'open' });
  expect(toUnits(order.amount)).toBe(toUnits(size));
  expect(toUnits(order.price)).toBe(toUnits('54000'));
  await expect.poll(() => prepared?.venueClientOrderId, wait).toBeTruthy();
  expect(order.venueClientOrderId).toBe(prepared.venueClientOrderId);
  expect(calls.of('prepare').length).toBe(1);
  expect(calls.of('submit').length).toBe(1);
  const draft = calls.of('prepare')[0].body;
  const sent = calls.of('submit')[0].body;
  expect(Boolean(draft.intent.clientOrderKey)).toBe(true);
  expect(draft.intent.clientOrderKey === prepared.intent.clientOrderKey && sent.actionKey === draft.intent.clientOrderKey).toBe(true);
  const reserved = await dollars();
  expect(reserved.free + reserved.locked).toBe(initial.free);
  expect(reserved.locked).toBeGreaterThanOrEqual(toUnits(size) * 54000n);
  expect(reserved.locked).toBeLessThanOrEqual(toUnits('200'));
  // Deliver exactly what the page sent a second time, as on a reconnect. No second confirmation or signature.
  const client = await api(who);
  const again = await client.post('/api/v1/venue/submit', sent);
  expect(again.status).toBe(200);
  expect(again.body.outcome).toMatchObject({ definite: true, accepted: true, order: { venueOrderId: order.venueOrderId } });
  // This draft names a signer authorised only for this browser session. A fresh login cannot prepare with it.
  const otherSession = await client.post('/api/v1/venue/prepare', draft);
  expect(otherSession.status).toBe(403);
  const response = await page.request.fetch(original);
  expect(response.status()).toBe(200);
  const repeated = await response.json();
  expect(repeated.reused && repeated.signed).toBe(true);
  expect(repeated.lastOutcome.order.venueOrderId).toBe(order.venueOrderId);
  expect(await orders()).toEqual([order]);
  expect(await dollars()).toEqual(reserved);
  await tab(page, 'Home').click();
  await markets(page);
  const row = button(page, /^Buy 0\.\d+.*54,000/);
  await expect(row).toHaveCount(1, wait);
  await expect(row).toContainText('Buy ' + size);
  await row.click();
  await expect(page.getByRole('textbox', { name: /^At\b/ })).toHaveValue(/^54,?000(?:\.0+)?$/);
  await button(page, /^Cancel this order/).click();
  await button(page, /^Hold to cancel the order/i).click({ delay: 1200 });
  await expect.poll(orders, wait).toEqual([]);
  await expect.poll(dollars, wait).toEqual(initial);
  expect(await read('/positions')).toEqual([]);
  const history = await read('/order-history');
  expect(history).toHaveLength(1);
  expect(history[0].order.venueOrderId).toBe(order.venueOrderId);
});

// Catches losing the hold on a waiting buy during a reload and letting a second order reach the exchange.
test('J-cex-spot-02 #3 and #4 a lost answer still holds the market on reload until the exchange finds the client id', async ({ page }) => {
  test.setTimeout(250_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  const { privateKey, owner } = await wallet('BTC-PERP');
  await openToTrade(page, who, privateKey);
  const go = async () => {
    await page.goto('/trade');
    await expectFront(page, 'next');
    await markets(page);
    await button(page.getByRole('navigation', { name: 'What you can do' }), 'Buy').click();
  };
  const orders = async () => (await venueRecord(owner, '/open-orders')).value;
  const start = doorCalls(page);
  await go();
  await tab(page, 'At a price').click();
  await page.getByRole('textbox', { name: /^At or below/ }).fill('54000');
  const amount = page.getByRole('textbox', { name: /^You pay/ });
  await amount.fill('200');
  const review = await approvals(page);
  // Opening a fresh browser can sign the trading permission. Start counting trade requests with Review.
  expect(start.of('prepare').filter((x) => x.body.intent.kind === 'place_order').length).toBe(0);
  const calls = doorCalls(page);
  expect(await orders()).toEqual([]);
  await review.click();
  const hold = button(page, /^Hold to buy .*BTC/i);
  await expect(hold).toBeEnabled(wait);
  let release = false,
    accepted = 0;
  // Hold the first reconciliation after reload in flight until the customer has read the block.
  let reloading = false,
    answer;
  const mayAnswer = new Promise((resolve) => {
    answer = resolve;
  });
  const lookups = [];
  await page.route('**/api/v1/venue/submit', async (route) => {
    const result = await route.fetch();
    expect(result.ok()).toBe(true);
    if ((await result.json()).outcome.accepted) accepted++;
    await route.abort('connectionreset');
  });
  const lookup = '/api/v1/venue/orders/by-client-id';
  await retryAlone(page, [lookup]);
  await page.route(
    (url) => url.pathname === lookup,
    async (route) => {
      const id = new URL(route.request().url()).searchParams.get('clientOrderId');
      const request = { id, release };
      lookups.push(request);
      if (reloading && !release) {
        await mayAnswer;
        request.release = release;
      }
      if (!release) return route.abort('connectionreset');
      await route.continue();
    },
  );
  await page.route('**/venueAction.settle**', (route) => (release ? route.continue() : route.abort('connectionreset')));
  await hold.click({ delay: 1200 });
  await expect(page.getByRole('heading', { name: 'No answer yet' })).toBeVisible(wait);
  await expect(page.getByText('We are finding out', { exact: true })).toBeVisible(wait);
  await expect(hold).toHaveCount(0);
  await expect.poll(orders, wait).toHaveLength(1);
  const [order] = await orders();
  expect(order).toMatchObject({ symbol: 'BTC-USDC', side: 'buy', status: 'open' });
  expect(toUnits(order.price)).toBe(toUnits('54000'));
  const id = order.venueClientOrderId;
  expect(Boolean(id)).toBe(true);
  await expect.poll(() => lookups.some((q) => q.id === id && !q.release), wait).toBe(true);
  const first = lookups.length;
  reloading = true;
  await page.reload();
  await expectFront(page, 'next');
  await go();
  await amount.fill('200');
  const waiting = page.getByText(/Until it answers, nothing else goes out in BTC/).first();
  const open = button(page, /^Open your wallet/);
  await expect(open.or(waiting).first()).toBeVisible(wait);
  if (await open.isVisible()) await open.click();
  await expect(waiting).toBeVisible(wait);
  await expect(page.getByRole('button', { name: /^Review\b/, disabled: false })).toHaveCount(0);
  await expect.poll(() => lookups.slice(first).some((q) => q.id === id), wait).toBe(true);
  expect(calls.of('submit').length).toBe(1);
  release = true;
  answer();
  await expect.poll(() => lookups.some((q) => q.id === id && q.release), wait).toBe(true);
  await expect(waiting).toBeHidden(wait);
  await tab(page, 'Home').click();
  await markets(page);
  const row = button(page, /^Buy 0\.\d+.*54,000/);
  await expect(row).toHaveCount(1, wait);
  expect(accepted).toBe(1);
  expect(calls.of('prepare').length).toBe(1);
  expect(calls.of('prepare')[0].body.intent.kind).toBe('place_order');
  expect(calls.of('submit').length).toBe(1);
  expect(await orders()).toEqual([order]);
  expect((await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: id })).value).toEqual(order);
});
