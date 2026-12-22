import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { closedWholeInPanel } from '../../../../../../tests/real-app/closed-in-view.mjs';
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

for (const [width, height, feedback] of [
  [1440, 900],
  [1710, 985],
  [2400, 900],
  // Catches: the beta question clipped the second fill. The normal desk build omits that strip.
  [1440, 900, true],
])
  test(`desk at ${width}x${height}${feedback ? ' with beta feedback' : ''}: a long History shows the newest closed position and the fills that closed it together, whole in the panel`, async ({
    page,
  }) => {
    if (feedback)
      await page.addInitScript(() => {
        window.__BETA_VOLT_ROOMS__ = [];
      });
    const history = twelveClosedPositionsNewestClosedInTwoParts();
    await openDesk(page, width, height, () =>
      page.route(/\/api\/v1\/venue\/fills(\?|$)/, (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value: history.fills }),
        }),
      ),
    );
    if (feedback) await expect(page.getByTestId('beta-move-question')).toBeVisible();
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

// Catches: every row of a taller panel going to the older closed positions, so a close filled in three or more parts never shows whole beside its fills.
// Also a helper that knows only one layout's border: the desk opens on Summit, whose borders have another name.
for (const [layout, parts, older] of [
  ['P&L', 3, 1],
  ['P&L', 4, 1],
  ['P&L', 8, 1],
  ['P&L', 3, 17],
  ['P&L', 6, 17],
  ['Summit', 3, 1],
  ['Summit', 8, 17],
])
  test(`${layout} layout at 1440x900: a position closed in ${parts} parts after ${older} older shows whole with every closing fill, the panel made taller when they need it`, async ({
    page,
  }) => {
    const at = (seconds) => new Date(DEMO_NOW - seconds * 1000).toISOString();
    const fill = (fillId, side, amount, seconds, realisedPnl, symbol = 'BTC-PERP') => ({
      fillId,
      venueClientOrderId: `0x${symbol}${side}`,
      symbol,
      side,
      price: '60000',
      amount,
      role: 'taker',
      venueFee: '0.0216',
      builderFee: '0.0036',
      feeAsset: 'USDC',
      realisedPnl,
      filledAt: at(seconds),
    });
    const closes = Array.from({ length: parts }, (_, i) => fill(`test-close-${i}`, 'sell', '0.001', 60 - i, '-0.01'));
    const olderClosedBetweenTheNewestAndItsFills = Array.from({ length: older }, (_, i) => [
      fill(`test-eth-open-${i}`, 'buy', '0.01', 7300 + (older - i) * 200, null, 'ETH-PERP'),
      fill(`test-eth-close-${i}`, 'sell', '0.01', 7200 + (older - i) * 200, '-0.01', 'ETH-PERP'),
    ]).flat();
    const value = [...olderClosedBetweenTheNewestAndItsFills, fill('test-open', 'buy', `0.00${parts}`, 120, null), ...closes];
    await openDesk(page, 1440, 900, () =>
      page.route(/\/api\/v1\/venue\/fills(\?|$)/, (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value }),
        }),
      ),
    );
    if (layout === 'P&L') {
      await page.getByTestId('perps-layout-add').click();
      await page.getByTestId('perps-preset-pnl').click();
    }
    const blotter = page.getByTestId('venue-blotter');
    await blotter.getByRole('button', { name: 'History', exact: true }).click();
    const closed = blotter.locator(`tr[data-closed="BTC-PERP"][data-closed-at="${closes.at(-1).filledAt}"]`);
    const closing = closes.map(({ fillId }) => ({ fillId, line: blotter.locator(`tr[data-fill="${fillId}"]`) }));
    for (const { line } of closing) await expect(line).toHaveCount(1);
    await expect(blotter.locator('tr[data-closed]')).toHaveCount(older + 1);
    if (layout !== 'P&L') return closedWholeInPanel(page, closed, closing);
    const border = page.getByRole('separator', { name: 'Resize Closed trades and Positions and orders', exact: true });
    const preset = Number(await border.getAttribute('aria-valuenow'));
    await closedWholeInPanel(page, closed, closing);
    const now = Number(await border.getAttribute('aria-valuenow'));
    if (parts >= 8) expect(now, 'the panel made taller').toBeLessThan(preset);
    else if (older === 1) expect(now, 'the preset height already shows them all').toBe(preset);
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/history-${parts}-parts-${older}-older.png` });
  });
