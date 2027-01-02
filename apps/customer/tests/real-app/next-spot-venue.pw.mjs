// World: book, restart
import { test, expect } from './journey.mjs';
import { allowUntil, coinsOnRecord, reviewCoin } from './next-coins.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { toUnits } from './stack.mjs';
import { testVenue, venueAccount, venueRecord } from './venue.mjs';

const run = nextVenue('spot');

// Catches: selling more coins than the review named, or buying a future instead of the coin. The old spot desk uses a different ticket.
test('buy a coin and sell part of it from Markets, matching each review and both balances to the fills', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  await openToTrade(page, run.read().listed, privateKey);

  const granted = new Set();
  await coinsOnRecord(
    page,
    owner,
    async (buy, typed) => {
      if (buy) await page.goto('/trade');
      else await page.getByRole('tab', { name: 'Markets', exact: true }).click();
      await expectFront(page, 'next');
      await page
        .getByRole('listbox', { name: 'Markets' })
        .getByRole('option', { name: /\bBTC\b/ })
        .click({ timeout: 30_000 });
      return reviewCoin(page, { coin: 'BTC', buy, typed, granted });
    },
    async () => {
      await page.getByRole('tab', { name: 'Home', exact: true }).click();
      return (owned, shown) =>
        owned
          .getByRole('button')
          .filter({ has: page.getByText(/^(Bitcoin|BTC)$/) })
          .getByText(shown, { exact: true });
    },
    5,
  );

  // Catches: "E…" for Ethereum on Home in a wide window, where a coin's page beside it leaves the card as narrow as on a laptop (#21275).
  const name = page.getByRole('region', { name: 'What you own', exact: true }).getByText('Bitcoin', { exact: true });
  for (const [width, height] of [
    [1024, 768],
    [1440, 900],
    [1561, 900],
    [1710, 980],
    [2720, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() => name.evaluate((el) => [el, el.parentElement].every((x) => x.scrollWidth <= x.clientWidth)), {
        message: `Bitcoin is whole at ${width} px`,
      })
      .toBe(true);
  }
});

// Catches: money that was paid in and can't buy a coin, a wallet that is asked twice for the one balance, and a purchase that has to be
// typed again after it.
test('dollars that lie with the futures become one balance where the purchase stops, and buy what was typed', async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  const read = async (path, extra) => (await venueRecord(owner, path, extra)).value;
  expect((await testVenue('/test/account-mode', { account: await venueAccount(owner), mode: 'standard' })).status).toBe(200);
  const { requests } = await openToTrade(page, run.read().listed, privateKey);
  const signed = () => requests.filter((one) => one.method === 'eth_signTypedData_v4').length;

  await page.goto('/trade');
  await expectFront(page, 'next');
  await page
    .getByRole('listbox', { name: 'Markets' })
    .getByRole('option', { name: /\bBTC\b/ })
    .click();
  await page.getByRole('navigation', { name: 'What you can do' }).getByRole('button', { name: 'Buy', exact: true }).click();
  const pays = page.getByRole('textbox', { name: /^You pay/ });
  await pays.fill('200');
  await expect(page.getByText(/\$1,000\.00 is in your futures balance.* as margin for your trades/).first()).toBeVisible();
  await stepPicture();
  expect((await read('/account-mode')).mode).toBe('standard');
  const before = signed();
  await page.getByRole('button', { name: /^Use one balance for coins and futures/ }).click();

  await expect.poll(async () => (await read('/account-mode')).mode, { timeout: 60_000 }).toBe('unified');
  await expect(page.getByText(/is in your futures balance/)).toHaveCount(0, { timeout: 60_000 });
  expect(signed() - before, 'the wallet was asked once').toBe(1);
  const review = page.getByRole('button', { name: /^Review\b/, disabled: false });
  await allowUntil(page, review, new Set());
  await expect(pays, 'the purchase goes on with what was typed').toHaveValue('200');
  await review.click();
  const hold = page.getByRole('button', { name: /^Hold to buy .*BTC/i });
  await expect(hold).toBeEnabled();
  const size = toUnits((await page.getByText('Size', { exact: true }).locator('..').locator('b').innerText()).split(' ')[0]);
  await hold.click({ delay: 1_200 });
  const bought = async () => (await read('/fills', { since: new Date(0).toISOString() })).reduce((n, one) => n + toUnits(one.amount), 0n);
  await expect.poll(bought, { message: 'the size that was reviewed' }).toBe(size);
  expect(await read('/order-history')).toHaveLength(1);
  expect(await read('/positions')).toEqual([]);
});
