import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

function twelveClosedPositionsNewestClosedInTwoParts() {
  const fills = [];
  const at = (minutes) => new Date(DEMO_NOW - minutes * 60_000).toISOString();
  const fill = (id, side, amount, minutes, realisedPnl, client) => ({
    fillId: `test-fill-${id}`,
    venueClientOrderId: client,
    symbol: 'BTC-PERP',
    side,
    price: '60000',
    amount,
    role: 'taker',
    venueFee: '0.0216',
    builderFee: '0.0036',
    feeAsset: 'USDC',
    realisedPnl,
    filledAt: at(minutes),
  });
  for (let i = 12; i >= 2; i--) {
    fills.push(fill(`open-${i}`, 'buy', '0.001', i * 60 + 5, null, `0xopen${i}`));
    fills.push(fill(`close-${i}`, 'sell', '0.001', i * 60, '-0.01', `0xclose${i}`));
  }
  fills.push(fill('open-1', 'buy', '0.001', 10, null, '0xopen1'));
  fills.push(fill('close-1a', 'sell', '0.0004', 6, '-0.004', '0xclose1a'));
  fills.push(fill('close-1b', 'sell', '0.0006', 3, '-0.006', '0xclose1b'));
  return { fills, closing: ['test-fill-close-1a', 'test-fill-close-1b'], closedAt: at(3) };
}

for (const [width, height] of [
  [1440, 900],
  [1710, 985],
  [2400, 900],
])
  test(`desk at ${width}x${height}: a long History shows the newest closed position and the fills that closed it together, whole in the panel`, async ({
    page,
  }) => {
    const history = twelveClosedPositionsNewestClosedInTwoParts();
    await openDesk(page, width, height, () =>
      page.route(/\/api\/v1\/venue\/fills(\?|$)/, (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value: history.fills }),
        }),
      ),
    );
    const blotter = page.getByTestId('venue-blotter');
    await blotter.getByRole('button', { name: 'History', exact: true }).click();
    const panel = blotter.getByTestId('venue-history');
    await expect(panel.locator('tr[data-closed]')).toHaveCount(12);
    const closed = panel.locator(`tr[data-closed="BTC-PERP"][data-closed-at="${history.closedAt}"]`);
    const closing = history.closing.map((id) => panel.getByTestId('venue-fills').locator(`tr[data-fill="${id}"]`));
    const wholeInEveryClippingBoxAndTheWindow = (line) =>
      line.evaluate((el) => {
        const r = el.getBoundingClientRect();
        for (let box = el.parentElement; box; box = box.parentElement) {
          if (!/auto|scroll|hidden|clip/.test(getComputedStyle(box).overflowY)) continue;
          const edge = box.getBoundingClientRect();
          if (r.top < edge.top - 0.5 || r.bottom > edge.bottom + 0.5) return false;
        }
        return r.top >= -0.5 && r.bottom <= innerHeight + 0.5;
      });
    await panel.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    if (!(await Promise.all([closed, ...closing].map(wholeInEveryClippingBoxAndTheWindow))).every(Boolean))
      await closed.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    expect(await wholeInEveryClippingBoxAndTheWindow(closed), 'the newest closed position whole in the panel').toBe(true);
    for (const [i, line] of closing.entries())
      expect(await wholeInEveryClippingBoxAndTheWindow(line), `closing fill ${history.closing[i]} whole in the panel`).toBe(true);
  });
