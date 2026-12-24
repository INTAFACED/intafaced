// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { fillTicket, openToTrade, windowsAway } from './next-front.mjs';
const run = nextVenue('caps');
const wait = { timeout: 30_000 };
// Catches a typed order taking the leverage of the previous market or silently cutting the requested leverage to fit.
test('J-derivatives-21 #3 and J-derivatives-27 #3 refuse an opening order one step above each market cap', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  expect((await testVenue('/test/session', { symbol: 'XSTK-PERP', state: 'open', published: true })).status).toBe(200);
  const { owner, privateKey } = await wallet('XAU-PERP');
  const read = async (path) => (await venueRecord(owner, path)).value;
  const listings = await read('/markets');
  await openToTrade(page, run.read().listed, privateKey);
  const calls = doorCalls(page);
  for (const [base, size, stop] of [
    ['XAU', '0.5', '2550'],
    ['XSTK', '2', '190'],
  ]) {
    const market = base + '-PERP';
    const cap = listings.find((m) => m.symbol === market).maxLeverageBps / 10_000;
    expect(Number.isInteger(cap) && cap > 0).toBe(true);
    await fillTicket(page, { market, side: 'long', size, stop });
    const leverage = page.getByRole('combobox', { name: 'Leverage', exact: true });
    await expect(leverage.getByRole('option').last()).toHaveText(cap + '×', wait);
    await page.keyboard.press('Control+k');
    const box = page.getByRole('dialog', { name: 'Search and do anything' });
    await box.getByRole('combobox').fill('long ' + base.toLowerCase() + ' ' + (cap + 1) + 'x 500 stop ' + stop);
    await box.getByRole('option').first().click(wait);
    const refusal = base + ' allows up to ' + cap + 'x.';
    await page
      .getByText(refusal, { exact: false })
      .first()
      .evaluate((el) => {
        el.textContent = 'Allows up to 100x.';
      });
    await expect(page.getByText(refusal, { exact: false }).first()).toBeVisible(wait);
    await expect(page.getByRole('button', { name: /^Confirm / })).toHaveCount(0);
    expect(calls.of('submit')).toEqual([]);
    expect(await read('/order-history')).toEqual([]);
    expect(await read('/positions')).toEqual([]);
    await windowsAway(page);
  }
});
