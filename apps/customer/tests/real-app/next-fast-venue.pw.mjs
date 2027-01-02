// World: book, restart
import { test, expect } from './journey.mjs';
import { toUnits } from './stack.mjs';
import { testVenue, testVenueMinuteHasRoom, venueRecord } from './venue.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { anotherStop, answer, closeHalf, fillTicket, openToTrade, review, send, theTrade, windowsAway } from './next-front.mjs';

const run = nextVenue('fast');
const market = 'BTC-PERP';
const wait = { timeout: 30_000 };
const ORDERS = 20;
const SIZE = '0.0005';
const spent = async () => (await testVenue('/test/switches', {})).body.appWeightMinute;
const sum = (rows) => rows.reduce((all, one) => all + one, 0n);

// Catches: somebody who trades fast and then can't close, because the app used up what the exchange lets it read in a minute (#23141).
test('after twenty orders in half a minute, half of it closes and the stop moves', async ({ page }, info) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  await page.setViewportSize({ width: 1710, height: 980 });
  const { owner, privateKey } = await wallet(market);
  await openToTrade(page, run.read().listed, privateKey);
  await fillTicket(page, { market, side: 'long', size: SIZE, stop: '57000' });
  const buy = theTrade(page);
  const pressed = async (one) => {
    expect(await review(one)).toMatchObject({ sends: true });
    await send(one);
    expect(await answer(one)).toMatchObject({ result: 'accepted' });
    await windowsAway(page);
  };
  await pressed(buy);
  const held = async () => sum((await venueRecord(owner, '/positions')).value.map((one) => toUnits(one.size)));
  const stops = async () => (await venueRecord(owner, '/open-orders')).value.filter((one) => one.trigger);

  // A whole minute of the exchange's for all of it: then what it spends is known.
  await testVenueMinuteHasRoom(14_000);
  const size = page.locator('.field[data-label="Size"] input').first();
  const confirm = page.locator('dialog.review .confirmFoot').getByRole('button', { name: /^Confirm/ });
  const began = Date.now();
  const before = await spent();
  for (let i = 0; i < ORDERS; i += 1) {
    await size.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type(SIZE, { delay: 20 });
    await page.keyboard.press('Enter');
    await expect(confirm).toBeEnabled(wait);
    await page.keyboard.press('Enter');
    await answer(buy);
    await windowsAway(page);
  }
  console.log(`${ORDERS} orders in ${Date.now() - began} ms; the minute before and after:`, before, await spent());
  const all = toUnits(SIZE) * BigInt(ORDERS + 1);
  await expect.poll(held, wait).toBe(all);
  await pressed(closeHalf(page, market));
  await expect.poll(held, wait).toBeLessThan(all);
  const left = await held();
  await pressed(await anotherStop(page, market, '58000'));
  await expect
    .poll(async () => (await stops()).map((one) => `${one.trigger.price} ${toUnits(one.amount ?? one.size)}`), wait)
    .toEqual([`58000 ${left}`]);
  console.log('after the close and the stop:', await spent());
  await info.attach('after fast orders', { body: await page.screenshot(), contentType: 'image/png' });
});
