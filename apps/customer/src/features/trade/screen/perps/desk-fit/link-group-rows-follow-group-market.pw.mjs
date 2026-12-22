import { publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { accountStore, connected, openLinkedDesk, shot } from '../testing/link-desk.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

async function routeFundingPayments(page) {
  const venueId = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.venue.id;
  const at = (hours) => new Date(DEMO_NOW - hours * 3_600_000).toISOString();
  const payment = (n, symbol, side, amount) => ({
    paymentId: `TEST-${n}`,
    symbol,
    side,
    size: symbol === 'BTC-PERP' ? '0.25' : '3',
    markPrice: null,
    rate: '0.0001',
    amount,
    asset: 'USDC',
    periodAt: at(n),
  });
  await page.route(/\/api\/v1\/venue\/funding-payments(\?|$)/, (route) =>
    route.fulfill({
      json: {
        venueId,
        asOf: at(0),
        reportedAt: at(0),
        test: true,
        value: [payment(3, 'BTC-PERP', 'long', '-1.2'), payment(2, 'ETH-PERP', 'short', '0.8'), payment(1, 'BTC-PERP', 'long', '-1.1')],
      },
    }),
  );
}

for (const [width, height] of [
  [1440, 900],
  [5120, 1440],
])
  test(`desk at ${width}x${height}: a position row picks the market for its own link group alone, and positions, orders, history and funding follow that market when asked, saying how many rows they hide`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const store = accountStore();
    await openLinkedDesk(page, width, height, async () => {
      await store.route(page);
      await routeFundingPayments(page);
      if (width > 3000) await publishLiveFigures(page);
    });
    const blotter = page.getByTestId('perps-blotter');
    const chart = page.getByTestId('perps-chart').locator('input.chart-symbol');
    const ticket = page.getByTestId('perps-ticket').locator('.pd-panel-head input').first();
    const positions = blotter.getByTestId('venue-positions').locator('tbody tr[data-symbol]');
    const note = blotter.getByTestId('panel-rows-note');
    const scope = blotter.getByRole('group', { name: 'Rows shown' });
    const all = scope.getByRole('button', { name: 'All markets', exact: true });
    const here = scope.getByRole('button', { name: /^This market/ });
    const tab = (name) => blotter.getByRole('group', { name: 'Positions' }).getByRole('button', { name, exact: true });
    const pinned = page.locator('[data-testid^="perps-chart-"]:not([data-testid="perps-chart-search"])').locator('input.chart-symbol');
    const pinnedNow = () => pinned.evaluateAll((fields) => fields.map((one) => one.value));

    await expect(chart).toHaveValue('BTC-PERP');
    await expect(positions).toHaveCount(2);
    await shot(page, `link-rows-${width}-before`);
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(here).toHaveAttribute('aria-pressed', 'false');
    await expect(note).toHaveCount(0);
    const others = await pinnedNow();
    if (width > 3000) expect(others.length, 'the wide Summit keeps charts of their own markets').toBeGreaterThan(2);

    await positions
      .filter({ has: page.locator('td', { hasText: /^ETH-PERP$/ }) })
      .locator('td')
      .nth(2)
      .click();
    await expect(chart).toHaveValue('ETH-PERP');
    await expect(ticket).toHaveValue('ETH-PERP');
    expect(await pinnedNow(), 'charts outside the group keep their own markets').toEqual(others);

    await positions.filter({ has: page.locator('td', { hasText: /^BTC-PERP$/ }) }).focus();
    await page.keyboard.press('Enter');
    await expect(chart).toHaveValue('BTC-PERP');
    await expect(ticket).toHaveValue('BTC-PERP');
    expect(await pinnedNow()).toEqual(others);

    await here.click();
    await expect(here).toHaveAttribute('aria-pressed', 'true');
    await expect(here).toHaveAccessibleName(/BTC-PERP/);
    await expect(positions).toHaveCount(1);
    await expect(positions.first()).toHaveAttribute('data-symbol', 'BTC-PERP');
    await expect(note).toBeVisible();
    await expect(note).toHaveAttribute('data-hidden', '1');
    await expect(note).toContainText('BTC');
    await expect(note).toContainText('1 row hidden');
    await shot(page, `link-rows-${width}-this-market`);

    await chart.click();
    await chart.fill('ETH-PERP');
    await page
      .getByTestId('perps-chart')
      .getByTestId('perps-chart-search')
      .getByRole('option', { name: /^ETH-PERP\b/ })
      .click();
    await expect(ticket).toHaveValue('ETH-PERP');
    await expect(positions).toHaveCount(1);
    await expect(positions.first()).toHaveAttribute('data-symbol', 'ETH-PERP');
    await expect(here).toHaveAccessibleName(/ETH-PERP/);
    await expect(note).toContainText('ETH');

    await tab('Open orders').click();
    const orders = blotter.getByTestId('venue-open-orders').locator('tbody tr[data-row]');
    await expect(orders.first()).toBeVisible();
    for (const cell of await orders.locator('td[data-label="Market"]').allTextContents()) expect(cell).toBe('ETH-PERP');
    await expect(note).toBeVisible();
    expect(Number(await note.getAttribute('data-hidden'))).toBeGreaterThan(0);

    await tab('History').click();
    const history = blotter.getByTestId('venue-history');
    const fills = history.locator('[data-testid="venue-fills"] tbody tr[data-row]');
    await expect(history.getByTestId('panel-rows-note')).toBeVisible();
    for (const cell of await fills.locator('td[data-label="Market"]').allTextContents()) expect(cell).toBe('ETH-PERP');
    expect(Number(await history.getByTestId('panel-rows-note').getAttribute('data-hidden'))).toBeGreaterThan(0);

    await tab('Funding').click();
    const payments = blotter.getByTestId('venue-funding-payments').locator('tbody tr');
    await expect(payments).toHaveCount(1);
    await expect(payments.first()).toHaveAttribute('data-symbol', 'ETH-PERP');
    await expect(note).toHaveAttribute('data-hidden', '2');
    await expect(note).toContainText('2 rows hidden');
    await shot(page, `link-rows-${width}-funding`);

    await page.reload();
    await connected(page);
    await expect(chart).toHaveValue('ETH-PERP');
    await expect(here).toHaveAttribute('aria-pressed', 'true');
    await expect(positions).toHaveCount(1);
    await expect(positions.first()).toHaveAttribute('data-symbol', 'ETH-PERP');

    await note.getByRole('button', { name: 'Show every market' }).click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(positions).toHaveCount(2);
    await expect(note).toHaveCount(0);
  });
