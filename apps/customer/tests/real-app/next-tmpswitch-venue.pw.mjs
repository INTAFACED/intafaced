// World: book, restart
import { test, expect } from './journey.mjs';
import { reviewCoin } from './next-coins.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { venueRecord } from './venue.mjs';

const run = nextVenue('tmpswitch');
test('a receipt on Home stays with the account that sent the order', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const wait = { timeout: 30_000 };
  const { privateKey, owner } = await wallet('BTC-PERP');
  const second = await wallet('BTC-PERP');
  await openToTrade(page, run.read().listed, privateKey);
  await page.goto('/trade');
  await expectFront(page, 'next');
  await page
    .getByRole('listbox', { name: 'Markets' })
    .getByRole('option', { name: /\bBTC\b/ })
    .click(wait);
  const { hold } = await reviewCoin(page, { coin: 'BTC', buy: true, typed: '200', granted: new Set() });
  await expect(hold).toBeEnabled(wait);
  await hold.click({ delay: 1200 });
  const receipt = page.getByRole('heading', { name: /^Bought\b/ });
  const says = page.getByText('Switch back to the account that placed this order to see its receipt.');
  await expect(receipt).toBeVisible(wait);
  await page.screenshot({ path: test.info().outputPath('1-own.png') });
  await page.evaluate((to) => window.__testWallet.setAccount(to), second.owner);
  await page.waitForTimeout(4_000);
  await page.screenshot({ path: test.info().outputPath('2-other.png') });
  await expect(says).toBeVisible(wait);
  await expect(receipt).toHaveCount(0);
  await page.evaluate(() => window.__testWallet.setAccount(null));
  await page.waitForTimeout(4_000);
  await page.screenshot({ path: test.info().outputPath('3-back.png') });
  await expect(receipt).toBeVisible(wait);
  await expect(says).toHaveCount(0);
  expect((await venueRecord(owner, '/order-history')).value).toHaveLength(1);
});
