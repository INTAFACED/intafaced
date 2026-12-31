// World: book, restart
import { test, expect } from './journey.mjs';
import { toUnits } from './stack.mjs';
import { venueRecord } from './venue.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import {
  answer,
  anotherStop,
  expectFront,
  fillTicket,
  numbersIn,
  openToTrade,
  review,
  secondDesk,
  send,
  theTrade,
  windowsAway,
} from './next-front.mjs';

const run = nextVenue('calm');
const market = 'ETH-PERP';
const wait = { timeout: 30_000 };

// Catches Home continuing to count on a stop after the last working one disappeared, and an all clear that the full check behind "Am I safe?" doesn't give:
// this TEST exchange names no margin steps, so that check can't tell here (#18861). With a "go" from it, `ui/columns/alone.test.tsx` holds the all clear.
test('J-home-ia-01 #9 Home counts on the stop only while the open trade has it, and gives no all clear that the full check does not', async ({
  page,
}) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(market);
  const read = async (path) => (await venueRecord(owner, path)).value;
  const exits = () => read('/open-orders');
  const position = async () => {
    const held = await read('/positions');
    expect(held).toMatchObject([{ symbol: market, side: 'long' }]);
    expect(toUnits(held[0].size)).toBe(toUnits('0.1'));
  };
  await openToTrade(page, run.read().listed, privateKey, 15000);
  await fillTicket(page, { market, side: 'long', size: '0.1', stop: '2950' });
  const buy = theTrade(page);
  const reviewBuy = await review(buy);
  expect(reviewBuy.sends, reviewBuy.words).toBe(true);
  expect(numbersIn(reviewBuy.words).map(toUnits)).toContain(toUnits('2950'));
  await send(buy);
  expect((await answer(buy)).result).toBe('accepted');
  await windowsAway(page);
  await expect
    .poll(exits, wait)
    .toMatchObject([{ symbol: market, reduceOnly: true, side: 'sell', trigger: { source: 'mark', state: 'waiting' } }]);
  expect(toUnits((await exits())[0].remaining)).toBe(toUnits('0.1'));
  await position();
  const home = await page.context().newPage();
  await secondDesk(home, privateKey);
  await home.goto('/home');
  await expectFront(home, 'next');
  const quiet = home.getByRole('region', { name: 'What needs you', exact: true });
  const warning = home.getByRole('region', { name: 'Needs you', exact: true });
  const trades = home.getByRole('region', { name: 'Open trades', exact: true });
  const clear = home.getByText('You can leave it alone', { exact: true });
  await expect(quiet).toContainText('Before you leave', wait);
  await expect(quiet).toContainText('1 auto-sell stays at the exchange.', wait);
  // The full check's own reason stands on the card too, not only that something is in the way.
  await expect(quiet).toContainText('ETH isn’t a market I know.', wait);
  await expect(clear).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  const remove = await anotherStop(page, market, '', '');
  const change = await review(remove);
  expect(change.sends, change.words).toBe(true);
  expect(change.words).toContain('Remove');
  await send(remove);
  await expect.poll(exits, wait).toEqual([]);
  await position();
  await home.bringToFront();
  // Removing the stop drops the line that counts on it immediately; for a non-liquidating trade (~$300 on $15,000),
  // proactive Needs you stays quiet while Open trades shows "No auto-sell"/"No auto-close" and "Am I safe?" still says no.
  await expect(trades).toContainText(/ETH.*No auto-(?:sell|close)/i, wait);
  await expect(home.getByText('1 auto-sell stays at the exchange')).toHaveCount(0, wait);
  await expect(clear).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  await home.reload();
  await expectFront(home, 'next');
  await expect(trades).toContainText(/ETH.*No auto-(?:sell|close)/i, wait);
  await expect(home.getByText('1 auto-sell stays at the exchange')).toHaveCount(0, wait);
  await expect(clear).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  await home.keyboard.press('Control+k');
  const ask = home.getByRole('combobox', { name: 'Search or say what to do' });
  await ask.fill('Am I safe?');
  await expect(home.getByText(/No\.\s*Your ETH trade has no auto-(?:sell|close)/i)).toBeVisible(wait);
  await position();
  expect(await exits()).toEqual([]);
});

// Catches a beta-only filter applied after selection, or a stale option still reachable by pressing Enter.
test('J-home-ia-02 #4 only rooms in this beta can be selected in Home and desk search', async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  const { privateKey } = await wallet(market);
  await openToTrade(page, run.read().listed, privateKey);
  for (const desk of [true, false]) {
    if (!desk) {
      await page.goto('/home');
      await expectFront(page, 'next');
    }
    const where = page.url();
    await page.keyboard.press('Control+k');
    const scope = desk ? page.getByRole('dialog', { name: 'Search and do anything' }) : page;
    const field = desk ? scope.getByRole('combobox') : scope.getByRole('combobox', { name: 'Search or say what to do' });
    await field.fill('activity');
    await expect(scope.getByRole('option', { name: /Activity/ }).first()).toBeVisible(wait);
    await field.fill('chain');
    // Nothing here is called that, so what is nearest stands there instead of an empty list. The room this beta doesn't have is never among it.
    await expect(scope.getByText(/^(?:I don’t know that yet\. You can|Closest to that)$/)).toBeVisible(wait);
    await expect(scope.getByRole('option').first()).toBeVisible(wait);
    await expect(scope.getByRole('option', { name: /\bchain\b/i })).toHaveCount(0);
    await field.press('Enter');
    await expect(page).toHaveURL(where);
    await expect(page.getByText('Not in this beta', { exact: true })).toHaveCount(0);
  }
});
