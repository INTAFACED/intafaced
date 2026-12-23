import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from './coin.mock.mjs';
import { venueBalances, venuePositions } from './coin.fixtures.mjs';

const shots = process.env.COIN_SHOTS ?? join(tmpdir(), 'intafaced-coin-shots');
mkdirSync(shots, { recursive: true });

const open = async (page, path = '/coin/BTC') => {
  await page.goto(path);
  await page.getByTestId('if-coin').waitFor();
};
const ready = async (page) => {
  await expect(page.getByTestId('price')).toBeVisible();
  await expect(page.getByTestId('coin-chart').locator('[data-chart]').first()).toBeAttached();
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
});

/** Trades in one interval of five, at only two prices, and the first interval opens at the other price than it closes at. */

test('your position: none open and none held says so, a failed read says it failed; with only coins held, the holding and its lot-book cost', async ({
  page,
}) => {
  await mock(page, { venuePositions: () => venuePositions([]) });
  await open(page, '/coin/IFC');
  await ready(page);
  await expect(page.getByTestId('your-coin')).toContainText('No IFC position');
  await open(page, '/coin/BTC');
  await ready(page);
  const spot = page.getByTestId('your-coin').getByTestId('coin-position');
  await expect(spot).toContainText('0.25 BTC');
  await expect(spot.locator('[data-figure="average-price"]')).toHaveText('$60,000.00');
  await expect(spot.locator('[data-figure="cost-basis"]')).toHaveText('$15,000.00');
  await expect(spot.locator('[data-figure="result"]')).toHaveText('+$1,953.10');
  await mock(page, { venuePositions: 'error' });
  await open(page, '/coin/IFC');
  await expect(page.getByTestId('your-coin')).toContainText('Your position couldn’t be read.');
  // Catches: a known spot balance masking a failed position read on an asset the person holds.
  await open(page, '/coin/BTC');
  await expect(page.getByTestId('your-coin')).toContainText('Your position couldn’t be read.');
  await expect(spot).toHaveCount(0);
});

test('your position: coins held on the venue count with the ledger’s, so a desk buy at launch shows as held (#15527)', async ({ page }) => {
  await mock(page, {
    venuePositions: () => venuePositions([]),
    venueBalances: () => venueBalances([{ asset: 'BTC', free: '0.05', locked: '0.05', total: '0.1' }]),
  });
  await open(page, '/coin/BTC');
  await ready(page);
  const spot = page.getByTestId('your-coin').getByTestId('coin-position');
  await expect(spot.locator('[data-figure="quantity"]')).toHaveText('0.35 BTC');
  await expect(spot.locator('[data-figure="available"]')).toHaveText('0.3 BTC');
});
