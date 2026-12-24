// World: book, restart
import { test, expect } from './journey.mjs';
import { api, toUnits } from './stack.mjs';
import { MINUTE, clearOfDayTurn, dayTurnWait } from './clock.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { answer, closeAll, fillTicket, numbersIn, openToTrade, review, send, theTrade, windowsAway } from './next-front.mjs';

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
