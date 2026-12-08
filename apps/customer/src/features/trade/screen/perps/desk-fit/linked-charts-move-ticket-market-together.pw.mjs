import { connectDeskWallet, openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Issue 13317: a market picked in a chart's search travels through that chart's link group and no further. The chart
// linked with the order ticket moves the ticket, the address and the order's review with it, so the chart read is the
// market the order is sent on; a chart in another group moves alone. Each layout comes back on the market it was left on.

/** The demo world's venue as one whose wallet signs each order, with a TEST preview, so Review opens on the desk. */
async function reviewable(page) {
  await publishLiveFigures(page);
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    const status = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW });
    const known = (value) => ({ known: true, value });
    return route.fulfill({
      json: {
        venueId: status.json.venue.id,
        asOf: new Date(DEMO_NOW).toISOString(),
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '30' },
          role: 'taker',
          venueFee: known({ asset: 'USDC', amount: '0.135' }),
          builderFee: known({ asset: 'USDC', amount: '0.03' }),
          perpetual: { leverageBps: 100000, marginMode: 'cross', initialMargin: known('30'), liquidationPrice: known('2700') },
        },
      },
    });
  });
}

/** The market a panel shows, as its own head's search field reads. */
const marketIn = (page, testId) => page.getByTestId(testId).locator('.pd-panel-head input').first();
/** The market a chart shows, as its symbol search reads. */
const chartOn = (page, testId) => page.getByTestId(testId).locator('input.chart-symbol');
/** The address's market. */
const address = (page) => new URL(page.url()).searchParams.get('symbol');

/** A market picked from a chart's own search: its field pressed, the symbol typed, its row in the list pressed. */
async function pickInChart(page, testId, symbol) {
  const field = chartOn(page, testId);
  await field.click();
  await field.fill(symbol);
  const list = page.getByTestId(testId).getByTestId('perps-chart-search');
  await expect(list).toBeVisible();
  await list.getByRole('option', { name: new RegExp(`^${symbol}\\b`) }).click();
}

/** The layout shown, by its tab. */
async function showLayout(page, name) {
  const layouts = page.getByTestId('perps-layouts');
  await layouts.getByRole('button', { name, exact: true }).click();
  await expect(layouts.locator('[aria-current="true"]')).toHaveText(name);
}

/**
 * The chart linked with the ticket, the ticket, the ticket's size field and the address all on one market. A desk opened
 * on an address with no market in it (`bare`) may keep the address bare until a market is picked or a layout switched;
 * it never names another market.
 */
async function deskOn(page, symbol, { bare = false } = {}) {
  const base = symbol.replace(/-PERP$/, '');
  await expect(chartOn(page, 'perps-chart')).toHaveValue(symbol);
  await expect(marketIn(page, 'perps-ticket')).toHaveValue(symbol);
  await expect(page.getByTestId('perps-ticket').getByRole('textbox', { name: `Size (${base})`, exact: true })).toBeVisible();
  if (bare) await expect.poll(() => [symbol, null].includes(address(page)), `the address names ${symbol} or none`).toBe(true);
  else await expect.poll(() => address(page)).toBe(symbol);
}

test('desk at 1440x900: ETH-PERP picked in the linked chart’s search moves the chart, the ticket and the address, and the review names ETH-PERP', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => reviewable(page));
  await showLayout(page, 'Trade');
  await expect(chartOn(page, 'perps-chart')).toHaveValue('BTC-PERP');
  await expect(marketIn(page, 'perps-ticket')).toHaveValue('BTC-PERP');

  await pickInChart(page, 'perps-chart', 'ETH-PERP');
  await deskOn(page, 'ETH-PERP');

  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('textbox', { name: 'Size (ETH)', exact: true }).fill('0.1');
  await ticket.getByRole('button', { name: 'Review long' }).click({ timeout: 5_000 });
  const review = page.locator('dialog:modal');
  await expect(review).toHaveCount(1);
  await expect(review.locator('[data-line="market"]')).toHaveText('ETH-PERP');
  await expect(review.locator('[data-line="order-size"]')).toHaveText('0.1 ETH');
  await expect(review.getByRole('button', { name: 'Open long' })).toBeVisible();
});

test('desk at 1440x900: in Two charts, a market picked in the second chart’s group leaves the ticket and the first chart where they were', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => reviewable(page));
  await showLayout(page, 'Two charts');
  await expect(chartOn(page, 'perps-chart-2')).toHaveValue('ETH-PERP');
  await deskOn(page, 'BTC-PERP', { bare: true });
  // The first chart is in the ticket's link group, the second in another.
  const groupOf = async (testId) => {
    const label = await page
      .getByTestId(testId)
      .getByRole('img', { name: /^Link group \d, on / })
      .first()
      .getAttribute('aria-label');
    return label.match(/^Link group (\d)/)[1];
  };
  expect(await groupOf('perps-chart')).toBe(await groupOf('perps-ticket'));
  expect(await groupOf('perps-chart-2')).not.toBe(await groupOf('perps-ticket'));

  await pickInChart(page, 'perps-chart-2', 'XSTK-PERP');
  await expect(chartOn(page, 'perps-chart-2')).toHaveValue('XSTK-PERP');
  await deskOn(page, 'BTC-PERP', { bare: true });

  // And the first chart's pick reaches the ticket, leaving the second chart on its own market.
  await pickInChart(page, 'perps-chart', 'ETH-PERP');
  await deskOn(page, 'ETH-PERP');
  await expect(chartOn(page, 'perps-chart-2')).toHaveValue('XSTK-PERP');
});

test('desk at 1440x900: each layout comes back on the market it was left on, after a switch and after a reload', async ({ page }) => {
  await openDesk(page, 1440, 900, () => reviewable(page));
  await showLayout(page, 'Trade');
  await pickInChart(page, 'perps-chart', 'ETH-PERP');
  await deskOn(page, 'ETH-PERP');

  await showLayout(page, 'Two charts');
  await deskOn(page, 'BTC-PERP');
  await pickInChart(page, 'perps-chart', 'XSTD-PERP');
  await pickInChart(page, 'perps-chart-2', 'XSTK-PERP');
  await deskOn(page, 'XSTD-PERP');
  await expect(chartOn(page, 'perps-chart-2')).toHaveValue('XSTK-PERP');

  // After a switch.
  await showLayout(page, 'Trade');
  await deskOn(page, 'ETH-PERP');
  await showLayout(page, 'Two charts');
  await deskOn(page, 'XSTD-PERP');
  await expect(chartOn(page, 'perps-chart-2')).toHaveValue('XSTK-PERP');

  // After a reload, on the desk's own address with no market in it: the layout shown and the one behind it each keep theirs.
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect(page.getByTestId('perps-layouts').locator('[aria-current="true"]')).toHaveText('Two charts');
  await deskOn(page, 'XSTD-PERP', { bare: true });
  await expect(chartOn(page, 'perps-chart-2')).toHaveValue('XSTK-PERP');
  await showLayout(page, 'Trade');
  await deskOn(page, 'ETH-PERP');
});
