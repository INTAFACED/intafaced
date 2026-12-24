// World: book, restart
import { test, expect } from './journey.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { signedOnVenue, venueNow, doorCalls } from './venue-door.mjs';
import { api, toUnits } from './stack.mjs';
import { MINUTE, clearOfDayTurn, dayTurnWait } from './clock.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import {
  answer,
  anotherStop,
  closeHalf,
  closeAll,
  fillTicket,
  numbersIn,
  openToTrade,
  review,
  send,
  theTrade,
  windowsAway,
} from './next-front.mjs';

const run = nextVenue('loss');
const market = 'ETH-PERP';
const wait = { timeout: 30_000 };
test.use({ timezoneId: 'UTC' });
async function mark(price) {
  for (const path of ['/test/set-mark', '/test/ladder-mid']) expect((await testVenue(path, { symbol: market, price })).status).toBe(200);
}
async function trade(act, figures) {
  const { sends, words } = await review(act);
  expect(sends, words).toBe(true);
  for (const figure of figures) expect(numbersIn(words), words).toContain(figure);
  await send(act);
  const result = await answer(act);
  expect(result.result, result.words).toBe('accepted');
}
const record = async (owner, path, more) => (await venueRecord(owner, path, more)).value;
// Half up, as on the desk. Keep every digit through the subtraction of both fees.
function cash(units) {
  const cents = (units + toUnits('0.005')) / toUnits('0.01');
  return cents / 100n + '.' + String(cents % 100n).padStart(2, '0');
}
async function lossAtVenue(owner, since) {
  const fills = await record(owner, '/fills', { since });
  expect(fills).toHaveLength(2);
  let loss = 0n;
  for (const fill of fills) {
    expect(fill.feeAsset).toBe('USDC');
    loss += toUnits(fill.venueFee) + toUnits(fill.builderFee) - toUnits(fill.realisedPnl ?? '0');
  }
  for (const payment of await record(owner, '/funding-payments', { since })) loss -= toUnits(payment.amount);
  expect(await record(owner, '/positions')).toEqual([]);
  return loss;
}

async function limit(page, amount, words) {
  await windowsAway(page);
  await page.keyboard.press('Control+k');
  const box = page.getByRole('dialog', { name: 'Search and do anything' });
  await box.getByRole('combobox').fill('day limit ' + amount);
  await box
    .getByRole('option')
    .filter({ hasText: 'Day limit ' + amount + ' USDC' })
    .click(wait);
  await expect(box).toContainText(words, wait);
  // An immediate second press is deliberately ignored while the review opens.
  const saved = page.waitForResponse((r) => r.url().includes('dailyLoss.set'), wait);
  await box.getByRole('button', { name: /^Set it/ }).click({ delay: 1200 });
  expect((await saved).ok()).toBe(true);
  await expect(box.getByRole('button', { name: /^Set it/ })).toHaveCount(0, wait);
  if (await box.isVisible()) await page.keyboard.press('Escape');
}

// Catches a limit applied a day too late, a fee missing from the loss, or an order getting out on a stale review.
test('J-derivatives-35 #6 tightening a day limit holds the next order now, even after asking to lift it', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const sameDay = 8 * MINUTE;
  test.setTimeout(sameDay + dayTurnWait(Date.now(), sameDay));
  await clearOfDayTurn(page, sameDay);
  const { privateKey, owner } = await wallet(market);
  const who = run.read().listed;
  const me = await api(who);
  const rule = async () => {
    const response = await me.get('/api/trade/trpc/dailyLoss.get?input=' + encodeURIComponent(JSON.stringify({ owner })));
    expect(response.status).toBe(200);
    return response.body.result.data;
  };
  await mark('3000');
  await openToTrade(page, who, privateKey);
  expect(await rule()).toMatchObject({ active: null, pending: null });
  await limit(page, '100', 'When today’s loss reaches 100 USDC, new trades wait until tomorrow 00:00.');
  await expect.poll(rule, wait).toMatchObject({ active: { limit: '100', mode: 'blocking' }, pending: null });
  await fillTicket(page, { market, side: 'long', size: '0.2', stop: '2550' });
  await trade(theTrade(page), ['0.2', '2550']);
  try {
    await mark('2700');
    await expect.poll(async () => toUnits((await record(owner, '/positions'))[0].markPrice), wait).toBe(toUnits('2700'));
    await trade(closeAll(page, market), ['0.2']);
    await expect.poll(() => record(owner, '/positions'), wait).toEqual([]);
  } finally {
    await mark('3000');
  }
  await windowsAway(page);
  const before = await rule();
  const loss = await lossAtVenue(owner, before.today.since);
  expect(loss > toUnits('50') && loss < toUnits('100')).toBe(true);
  expect(toUnits(before.today.loss)).toBe(loss);
  expect(before.today.reached).toBe(false);
  await expect(page.getByRole('button', { name: /^Day limit ·/ })).toContainText(cash(toUnits('100') - loss) + ' left', wait);
  let orders = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/venue/submit')) orders++;
  });
  await limit(page, '50', 'You lost ' + cash(loss) + ' USDC today, so new trades stop now, until tomorrow 00:00.');
  const held = {
    active: { limit: '50', mode: 'blocking' },
    today: { loss: before.today.loss, reached: true, resetsAt: before.today.resetsAt },
  };
  await expect.poll(rule, wait).toMatchObject({ ...held, pending: null });
  const blocked = page.getByRole('button', { name: 'Day limit reached · opens tomorrow 00:00' });
  await expect(blocked).toBeVisible(wait);
  await limit(page, '300', 'Until then your limit of 50 USDC holds.');
  await expect.poll(rule, wait).toMatchObject({ ...held, pending: { terms: { limit: '300', mode: 'blocking' } } });
  await expect(blocked).toBeVisible(wait);
  await fillTicket(page, { market, side: 'long', size: '0.2', stop: '2550' });
  const attempt = await review(theTrade(page));
  expect(attempt.sends, attempt.words).toBe(false);
  expect(attempt.words).toContain('You lost ' + cash(loss) + ' USDC today. Your own limit is 50 USDC.');
  expect(attempt.words).toContain('tomorrow 00:00');
  expect(orders).toBe(0);
  expect(await record(owner, '/open-orders')).toEqual([]);
  expect(await lossAtVenue(owner, before.today.since)).toBe(loss);
});

// Catches a day limit blocking the actions needed to take risk off, or a second press cutting more than intended.
test('J-derivatives-35 #4 a stopped trader can still cancel, move the stop and close the remainder', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const sameDay = 9 * MINUTE;
  test.setTimeout(sameDay + dayTurnWait(Date.now(), sameDay));
  await clearOfDayTurn(page, sameDay);
  const { owner, privateKey } = await wallet(market);
  const who = run.read().listed;
  await signedOnVenue(await venueNow(), privateKeyToAccount(privateKey), {
    kind: 'update_leverage',
    symbol: 'BTC-PERP',
    leverageBps: 50000,
    marginMode: 'isolated',
  });
  await mark('3000');
  await openToTrade(page, who, privateKey);
  const positions = () => record(owner, '/positions');
  const orders = () => record(owner, '/open-orders');
  const trades = async () => (await record(owner, '/order-history')).map((h) => h.order).filter((o) => !o.trigger);
  await limit(page, '50', 'When today’s loss reaches 50 USDC, new trades wait until tomorrow 00:00.');
  await fillTicket(page, { market, side: 'long', size: '0.4', stop: '2550' });
  await page.getByRole('combobox', { name: 'Leverage', exact: true }).selectOption('5');
  await trade(theTrade(page), ['0.4', '2550']);
  await fillTicket(page, { market: 'BTC-PERP', side: 'long', size: '0.002', price: '58500', stop: '57000' });
  await page.getByRole('combobox', { name: 'Leverage', exact: true }).selectOption('5');
  await trade(theTrade(page), ['0.002', '58500']);
  const bid = (await orders()).find((o) => !o.trigger);
  expect(bid.symbol).toBe('BTC-PERP');
  expect(toUnits(bid.remaining)).toBe(toUnits('0.002'));
  const stopped = page.getByRole('button', { name: 'Day limit reached · opens tomorrow 00:00' });
  try {
    await mark('2700');
    await expect.poll(async () => toUnits((await positions())[0].markPrice), wait).toBe(toUnits('2700'));
    await trade(closeHalf(page, market), ['0.2']);
    await windowsAway(page);
    await expect(stopped).toBeVisible(wait);
    const remaining = async () => {
      const open = await positions();
      expect(open).toHaveLength(1);
      expect(toUnits(open[0].size)).toBe(toUnits('0.2'));
      expect(open[0].side).toBe('long');
    };
    await remaining();
    expect((await orders()).some((o) => o.venueOrderId === bid.venueOrderId)).toBe(true);
    const changes = doorCalls(page);
    const action = async (a, amount) => {
      if (!a.inWindow) await expect(stopped).toBeVisible(wait);
      const n = changes.of('submit').length;
      const { sends, words } = await review(a);
      expect(sends, words).toBe(true);
      expect(words).not.toMatch(/limit reached|new trades wait|own limit/i);
      expect(numbersIn(words).map(toUnits), words).toContain(toUnits(amount));
      expect(changes.of('submit').length).toBe(n);
      await send(a);
      const outcome = await answer(a);
      expect(outcome.result, outcome.words).toBe('accepted');
      await windowsAway(page);
      const sent = changes
        .of('submit')
        .slice(n)
        .map((c) => c.body.actionKey);
      expect(sent.length).toBeGreaterThan(0);
      expect(new Set(sent).size).toBe(sent.length);
    };
    await action({ page, list: 'Open orders', button: page.getByRole('button', { name: 'Cancel BTC limit', exact: true }) }, '58500');
    await expect.poll(orders, wait).toHaveLength(1);
    const removed = (await trades()).find((o) => o.venueOrderId === bid.venueOrderId);
    expect(removed.status).toBe('canceled');
    expect(toUnits(removed.filled)).toBe(0n);
    await remaining();
    const [old] = await orders();
    expect(toUnits(old.trigger.price)).toBe(toUnits('2550'));
    await action(await anotherStop(page, market, '2600'), '2600');
    await expect.poll(orders, wait).toHaveLength(1);
    const [stop] = await orders();
    expect(stop).toMatchObject({ symbol: market, side: 'sell', reduceOnly: true, trigger: { role: 'stop_loss', state: 'waiting' } });
    expect(toUnits(stop.trigger.price)).toBe(toUnits('2600'));
    expect(toUnits(stop.remaining)).toBe(toUnits('0.2'));
    await remaining();
    await action(closeAll(page, market), '0.2');
    await expect.poll(positions, wait).toEqual([]);
    await expect.poll(orders, wait).toEqual([]);
    const closes = (await trades()).filter((o) => o.reduceOnly);
    expect(closes).toHaveLength(2);
    for (const o of closes) {
      expect(o).toMatchObject({ status: 'filled', symbol: market, side: 'sell' });
      expect(toUnits(o.filled)).toBe(toUnits('0.2'));
    }
    expect(new Set(closes.map((o) => o.venueOrderId)).size).toBe(2);
    await expect(stopped).toBeVisible(wait);
  } finally {
    await mark('3000');
  }
});
