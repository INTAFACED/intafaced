import { node, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const LATE_PARTS = /\/assets\/(VenueAccount|VenueContractRules)-[^/]*\.js$/;
const TABLE_FILE = /\/assets\/VenueBlotter-[^/]*\.js$/;
const HELD_READ = /\/api\/v1\/venue\/positions(\?|$)/;

const hold = async (page, what) => {
  let release;
  const released = new Promise((done) => (release = done));
  const held = [];
  await page.route(what, async (route) => {
    held.push(new URL(route.request().url()).pathname);
    await released;
    await route.fallback();
  });
  return { release, held };
};

async function openSignedIn(page, width, height, before) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishLiveFigures(page);
  const holds = await before();
  await page.goto('/trade/futures');
  return holds;
}

async function connect(page) {
  await page.getByRole('button', { name: 'Connect Demo Wallet' }).first().click({ timeout: 60_000 });
  const sheet = page.getByRole('button', { name: 'Continue in wallet' });
  const wallet = page.getByTestId('venue-ticket').first();
  await expect(sheet.or(wallet).first()).toBeVisible({ timeout: 30_000 });
  if (await sheet.isVisible()) await sheet.click();
}

const watchForBlank = (page) =>
  page.evaluate(() => {
    window.__blankFrames = 0;
    const look = () => {
      const body = document.querySelector('[data-testid="perps-blotter"] .pd-panel-body');
      if (body && !body.innerText.trim()) window.__blankFrames += 1;
      requestAnimationFrame(look);
    };
    look();
  });

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  // Catches: the whole Positions panel hidden while the fees or the contract rules under the table are still being fetched.
  test(`desk at ${width}x${height}: the open position shows after the wallet connects though the parts under it never arrive`, async ({
    page,
  }) => {
    const late = await openSignedIn(page, width, height, () => hold(page, LATE_PARTS));
    const panel = page.getByTestId('perps-blotter');
    await expect(panel.getByText('Your open positions show here.')).toBeVisible({ timeout: 60_000 });
    await watchForBlank(page);
    await connect(page);
    const row = panel.getByTestId('venue-positions').getByRole('row').filter({ hasText: 'BTC-PERP' }).first();
    await expect(row).toBeInViewport({ timeout: 30_000 });
    expect(late.held.some((path) => path.includes('VenueAccount-'))).toBe(true);
    expect(late.held.some((path) => path.includes('VenueContractRules-'))).toBe(true);
    await expect(panel.getByTestId('venue-account')).toHaveCount(0);
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/positions-parts-held-${width}.png`, animations: 'disabled' });
    late.release();
    await expect(panel.getByTestId('venue-account')).toHaveCount(1, { timeout: 30_000 });
    await expect(row).toBeInViewport();
    expect(await page.evaluate(() => window.__blankFrames), 'frames with nothing written in the Positions panel').toBe(0);
  });

// Catches: an empty Positions panel, with no word that anything is coming, while the table's own file or the account's rows are on their way.
test('desk at 2560x1440: the Positions panel says it is reading until the rows are known, first for the table, then for the rows', async ({
  page,
}) => {
  const [file, rows] = await openSignedIn(page, 2560, 1440, async () => [await hold(page, TABLE_FILE), await hold(page, HELD_READ)]);
  const panel = page.getByTestId('perps-blotter');
  await expect(panel.getByText('Your open positions show here.')).toBeVisible({ timeout: 60_000 });
  await watchForBlank(page);
  await connect(page);
  const reading = panel.getByTestId('venue-positions-loading');
  await expect(reading).toHaveText('Loading positions…', { timeout: 30_000 });
  const coming = panel.locator('tr[data-coming]');
  await expect(coming).toHaveCount(3);
  await expect(coming.first()).toBeInViewport();
  await expect(panel.getByTestId('venue-positions')).toHaveCount(0);
  expect(file.held).toHaveLength(1);
  file.release();
  await expect(panel.getByTestId('venue-positions')).toBeVisible({ timeout: 30_000 });
  await expect(reading).toHaveCount(1);
  await expect(coming).toHaveCount(3);
  await expect(coming.first()).toBeInViewport();
  if (process.env.PERPS_FIT_SHOTS)
    await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/positions-reading-2560.png`, animations: 'disabled' });
  rows.release();
  await expect(panel.getByTestId('venue-positions').getByRole('row').filter({ hasText: 'BTC-PERP' }).first()).toBeInViewport({
    timeout: 30_000,
  });
  await expect(reading).toHaveCount(0);
  await expect(coming).toHaveCount(0);
  expect(await page.evaluate(() => window.__blankFrames), 'frames with nothing written in the Positions panel').toBe(0);
});

for (const layout of ['trade', 'two-charts'])
  // Catches: a layout whose Close key starts at another share than the rest, so one press closes less than the trader reads elsewhere.
  test(`desk at 1440x900, layout ${layout}: every position's Close key starts at the whole position`, async ({ page }) => {
    await openSignedIn(page, 1440, 900, async () => null);
    await page.goto(`/trade/futures?layout=${layout}`);
    await connect(page);
    const closes = page.getByTestId('perps-blotter').getByTestId('venue-close');
    await expect(closes.first().getByRole('button', { name: 'Close 100%', exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(closes.first().getByRole('textbox')).toHaveValue('100');
  });
