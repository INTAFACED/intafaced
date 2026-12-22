import { LEAST_PLOT, node, publishValueHistory, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const PRESETS = [
  {
    tab: 'Trade',
    panels: ['perps-account', 'perps-markets', 'perps-chart', 'perps-orders', 'perps-blotter', 'perps-ticket'],
    below: ['perps-ticket'],
  },
  { tab: 'Chart focus', panels: ['perps-chart', 'perps-blotter', 'perps-ticket'] },
  { tab: 'Two charts', panels: ['perps-chart', 'perps-chart-2', 'perps-blotter', 'perps-ticket'] },
  { tab: 'Scanner', panels: ['perps-asset', 'perps-scanner', 'perps-chart', 'perps-ticket'], below: ['perps-ticket'] },
  { tab: 'P&L', panels: ['perps-pnl', 'perps-closed-trades', 'perps-blotter', 'perps-ticket'] },
  {
    tab: 'Options',
    panels: ['perps-account', 'perps-markets', 'perps-chart', 'perps-option-chain', 'perps-orders', 'perps-blotter', 'perps-ticket'],
    below: ['perps-ticket'],
  },
];

const CLOSED = [
  ['BTC-PERP', 'long', '212.4'],
  ['ETH-PERP', 'short', '-86.15'],
  ['BTC-PERP', 'short', null],
  ['ETH-PERP', 'long', '1175.2'],
];

async function publishAccount(page) {
  await publishValueHistory(page);
  const at = (hours) => new Date(DEMO_NOW - hours * 3_600_000).toISOString();
  const answer = (route, value) => route.fulfill({ json: { venueId: 'test-venue', asOf: at(0), test: true, value } });
  const fills = CLOSED.flatMap(([symbol, side, realisedPnl], i) => {
    const fill = (opening) => ({
      fillId: `f${i}${opening}`,
      venueClientOrderId: null,
      symbol,
      side: (side === 'long') === opening ? 'buy' : 'sell',
      price: opening ? '60000' : '60100',
      amount: '0.5',
      role: 'taker',
      venueFee: '0',
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl: opening ? null : (realisedPnl ?? '40'),
      filledAt: at((opening ? 9 : 4) + i * 20),
      positionBefore: opening ? '0' : side === 'long' ? '0.5' : '-0.5',
    });
    return realisedPnl === null ? [fill(false)] : [fill(false), fill(true)];
  });
  await page.route(/\/api\/v1\/venue\/fills(\?|$)/, (route) => answer(route, fills));
  await page.route(/\/api\/v1\/venue\/funding-payments(\?|$)/, (route) => answer(route, []));
}

test('desk at 1440x900: each preset draws its panels inside the window, none on another, every chart with a whole plot', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishAccount(page);
  await page.goto('/trade/futures?layout=trade');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  for (const preset of PRESETS) {
    await layouts.getByRole('button', { name: preset.tab, exact: true }).click();
    await expect(layouts.getByRole('button', { name: preset.tab, exact: true })).toHaveAttribute('aria-current', 'true');
    const frame = page.getByTestId('perps-frame');
    const shown = await frame.locator('section.pd-panel').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
    expect(shown).toEqual(preset.panels);
    const boxes = [];
    for (const id of preset.panels) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, id).not.toBeNull();
      expect(box.width, id).toBeGreaterThan(100);
      expect(box.height, id).toBeGreaterThan(100);
      if (preset.below?.includes(id)) expect(box.y, id).toBeGreaterThanOrEqual(900 - 0.5);
      else expect(box.y + box.height, id).toBeLessThanOrEqual(900 + 0.5);
      expect(box.x + box.width, id).toBeLessThanOrEqual(1440 + 0.5);
      boxes.push({ id, ...box });
    }
    for (const a of boxes)
      for (const b of boxes) {
        if (a === b) continue;
        const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(across > 1 && down > 1, `${a.id} on ${b.id}`).toBe(false);
      }
    if (preset.tab === 'P&L') {
      const panel = await page.getByTestId('perps-pnl').boundingBox();
      for (const id of ['perps-pnl-value-line', 'perps-pnl-line']) {
        const line = await page.getByTestId(id).boundingBox();
        expect(line?.height ?? 0, id).toBeGreaterThan(100);
        expect(line.y + line.height, id).toBeLessThanOrEqual(panel.y + panel.height + 0.5);
      }
      await expect(page.getByTestId('perps-pnl-change')).toHaveText('+301.45 USDC');
      const trades = page.getByTestId('perps-closed-trades');
      const box = await trades.boundingBox();
      await expect(trades.locator('[data-cell="net"]')).toHaveText(['+212.40 USDC', '−86.15 USDC', 'Not reported', '+1,175.20 USDC']);
      for (const cell of await trades.locator('[data-cell="net"]').all()) {
        const net = await cell.boundingBox();
        expect(net.x + net.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      }
    }
    for (const id of preset.panels.filter((one) => one.startsWith('perps-chart'))) {
      const plot = await page.getByTestId(id).getByTestId('pc-host').boundingBox();
      expect(plot?.height ?? 0, id).toBeGreaterThanOrEqual(LEAST_PLOT);
    }
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${preset.tab.toLowerCase().replace(/ /g, '-')}-1440.png` });
  }
});
