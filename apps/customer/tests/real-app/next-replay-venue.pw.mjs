// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import { afterClosing } from './next-balances.mjs';
import { doorCalls } from './venue-door.mjs';
import {
  openToTrade,
  expectFront,
  review,
  answer,
  send,
  fillTicket,
  theTrade,
  closeAll,
  windowsAway,
  ticketLeverage,
} from './next-front.mjs';
const run = nextVenue('replay');
const wait = { timeout: 30000 };
function net(fills) {
  const value = fills.reduce((s, f) => s + toUnits(f.realisedPnl ?? '0') - toUnits(f.venueFee) - toUnits(f.builderFee), 0n);
  const cents = ((value < 0n ? -value : value) + toUnits('0.005')) / toUnits('0.01');
  return (cents === 0n ? '' : value < 0n ? '−' : '+') + '$' + (cents / 100n).toString() + '.' + String(cents % 100n).padStart(2, '0');
}
// Catches replay showing the result of the wrong trade or counting it a second time in Activity.
test('J-charts-desk-20 #4 close two trades, replay the first and leave the same two results in Activity', async ({ page }) => {
  test.setTimeout(310000);
  page.setDefaultTimeout(30000);
  // Room for the chart's menu of past trades. What a narrow chart does instead comes at the end.
  await page.setViewportSize({ width: 1720, height: 1080 });
  const market = 'ETH-PERP';
  const { owner, privateKey } = await wallet(market);
  await openToTrade(page, run.read().listed, privateKey);
  const read = async (path, extra) => (await venueRecord(owner, path, extra)).value;
  const fills = () => read('/fills', { since: new Date(0).toISOString() });
  const calls = doorCalls(page);
  const confirm = async (act) => {
    const preview = await review(act);
    expect(preview.sends, preview.words).toBe(true);
    await send(act);
    const receipt = await answer(act);
    expect(receipt.result, receipt.words).toBe('accepted');
    await windowsAway(page);
  };
  const results = [];
  for (const size of ['0.1', '0.3']) {
    const prior = new Set((await fills()).map((f) => f.fillId));
    await fillTicket(page, { market, side: 'long', size, stop: '2850' });
    await ticketLeverage(page, '5');
    await confirm(theTrade(page));
    await confirm(closeAll(page, market));
    expect(await read('/positions')).toEqual([]);
    const own = (await fills()).filter((f) => !prior.has(f.fillId));
    for (const side of ['buy', 'sell'])
      expect(own.filter((f) => f.side === side).reduce((s, f) => s + toUnits(f.amount), 0n)).toBe(toUnits(size));
    results.push(net(own));
  }
  expect(new Set(results).size).toBe(2);
  const seen = await fills(),
    summary = await read('/account-summary'),
    n = calls.of('submit').length;
  const button = (where, name) => where.getByRole('button', { name, exact: true });
  const menu = button(page, 'Play back a trade');
  const first = button(page, /^Long 0\.1\b/);
  const last = button(page, /^Long 0\.3\b/);
  await menu.click();
  await expect(last).toContainText(results[1], wait);
  await expect(first).toContainText(results[0], wait);
  await first.click();
  const replay = page.getByRole('group', { name: 'Trade played back' });
  await expect(replay).toContainText('ETH long 0.1', wait);
  const time = replay.getByRole('slider', { name: 'Moment' });
  await time.press('Home');
  await expect(time).toHaveValue('0');
  await time.press('End');
  await expect(replay).toContainText(results[0]);
  await button(replay, 'Back to chart').click();
  await expect(replay).toHaveCount(0);
  await expect(page.getByRole('application', { name: /^ETH chart/ }).first()).toBeVisible();
  await menu.click();
  await expect(first).toContainText(results[0]);
  await expect(last).toContainText(results[1]);
  await page.keyboard.press('Escape');
  // A chart too narrow for the menu still plays the trade that is pressed in the list.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1310, height: 905 });
  await expect(menu).toHaveCount(0);
  await page.getByRole('tab', { name: 'History', exact: true }).click();
  await button(page, 'Closed trades').click();
  await button(page, 'Play back ETH long').first().click();
  await expect(replay).toContainText('ETH long', wait);
  await button(replay, 'Back to chart').click();
  await expect(replay).toHaveCount(0);
  await page.setViewportSize(size);
  expect(calls.of('submit').length).toBe(n);
  expect(await fills()).toEqual(seen);
  expect(await read('/account-summary')).toEqual(summary);
  await afterClosing(page, owner, START);
  await page.goto('/money/activity');
  await expectFront(page, 'next');
  const list = page.getByRole('region', { name: 'What happened', exact: true });
  await list.getByRole('tab', { name: 'Trades', exact: true }).click();
  for (const amount of results)
    await expect(list.getByRole('button').filter({ hasText: 'ETH' }).filter({ hasText: amount })).toHaveCount(1, wait);
});
