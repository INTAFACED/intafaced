import { expect, test } from '@playwright/test';
import { openDesk, routeChartMarkets, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const SPOT = 'PURR-USDC';
const PERP = 'BTC-PERP';
const VENUE = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.venue.id;
const context = { [SPOT]: { symbol: SPOT, venue: VENUE, kind: 'spot' }, [PERP]: { symbol: PERP, venue: VENUE, kind: 'perpetual' } };

const mixed = (own, other) => ({
  id: 'mixed-1',
  name: 'Both markets',
  savedAt: new Date(DEMO_NOW - 86_400_000).toISOString(),
  desk: {
    v: 2,
    columns: 24,
    panels: [
      { id: 'chart', type: 'chart', settings: { interval: '1h' }, grid: { x: 0, y: 0, w: 9, h: 16 } },
      { id: 'chart-2', type: 'chart', settings: { interval: '1h' }, grid: { x: 9, y: 0, w: 9, h: 16 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 16, w: 18, h: 8 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 18, y: 0, w: 6, h: 24 } },
    ],
    links: {
      members: { chart: 'green', positions: 'green', order: 'green', 'chart-2': 'blue' },
      groups: { green: context[own], blue: context[other] },
    },
  },
});
const OPENS = { timeout: 60_000 };
const chartOf = (page, symbol) =>
  page.locator('section.pd-panel[data-type="chart"]').filter({ has: page.locator(`[data-market="${symbol}"]`) });

async function openMixed(page, own, other, path) {
  const moneyCalls = [];
  page.on('request', (request) => {
    if (/\/venue\/(preview|prepare|submit)(\?|$)/.test(request.url())) moneyCalls.push(request.url());
  });
  const kept = {
    layouts: [],
    active: null,
    deleted: [],
    [own === SPOT ? 'spot' : 'perps']: { layouts: [mixed(own, other)], active: 'mixed-1' },
  };
  await openDesk(
    page,
    1440,
    900,
    async () => {
      await routeChartMarkets(page);
      await routeDeskSettings(page, 'trade.desk.layouts', kept);
    },
    path,
  );
  await expect(chartOf(page, own), `the chart of ${own}`).toHaveCount(1, OPENS);
  await expect(chartOf(page, other), `the chart of ${other}`).toHaveCount(1);
  return moneyCalls;
}

const rowsTooClose = (page) =>
  page.locator('section.pd-panel[data-type="order-entry"] .pdt-fields').evaluate((fields) => {
    const rows = [...fields.children].map((row) => ({ says: row.textContent.trim().slice(0, 24), box: row.getBoundingClientRect() }));
    const drawn = rows.filter(({ box }) => box.height > 1);
    return drawn
      .slice(1)
      .map(({ says, box }, i) => ({ says, gap: Math.round(box.top - drawn[i].box.bottom) }))
      .filter(({ gap }) => gap < 3);
  });

// Catches: a second widget in a spot layout falling back to the spot market, and its Long key trading the spot market.
test('a spot layout holds a perpetual chart: each trades its own market, on its own ticket, and nothing is reviewed or sent', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const moneyCalls = await openMixed(page, SPOT, PERP, `/trade/spot/${SPOT}`);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/mixed-spot-1440.png` });
  expect(await rowsTooClose(page), 'the ticket’s rows keep their distance in a mixed layout').toEqual([]);
  await page.setViewportSize({ width: 1100, height: 760 });
  await expect.poll(() => rowsTooClose(page), { message: 'and in its narrowest tile' }).toEqual([]);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/mixed-spot-1100.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(chartOf(page, SPOT).getByTestId('perps-chart-long')).toHaveText('Buy');
  await expect(chartOf(page, PERP).getByTestId('perps-chart-long')).toHaveText('Long');

  await chartOf(page, SPOT).getByTestId('perps-chart-short').click();
  await expect(page.locator('form[data-testid="dk-form"][data-side="sell"]')).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === `/trade/spot/${SPOT}`);

  await chartOf(page, PERP).getByTestId('perps-chart-short').click();
  await expect(page).toHaveURL((url) => url.pathname === '/trade/futures' && url.searchParams.get('symbol') === PERP);
  await expect(page.locator('.pd[data-screen="perps"]')).toBeVisible(OPENS);
  const ticket = page.locator('section.pd-panel[data-type="order-entry"]');
  await expect(ticket.getByRole('button', { name: 'Short', exact: true })).toHaveAttribute('aria-pressed', 'true', OPENS);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(
    moneyCalls.filter((url) => !url.includes('/preview')),
    'nothing was prepared or sent',
  ).toEqual([]);
});

test('a perpetual layout holds a spot chart: Buy on it opens the spot desk of that market', async ({ page }) => {
  test.setTimeout(180_000);
  const moneyCalls = await openMixed(page, PERP, SPOT, `/trade/futures?symbol=${PERP}`);
  await expect(chartOf(page, SPOT).getByTestId('perps-chart-long')).toHaveText('Buy');
  await expect(chartOf(page, PERP).getByTestId('perps-chart-long')).toHaveText('Long');
  await chartOf(page, SPOT).getByTestId('perps-chart-short').click();
  await expect(page).toHaveURL((url) => url.pathname === `/trade/spot/${SPOT}`);
  await expect(page.locator('form[data-testid="dk-form"][data-side="sell"]')).toBeVisible(OPENS);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(
    moneyCalls.filter((url) => !url.includes('/preview')),
    'nothing was prepared or sent',
  ).toEqual([]);
});
