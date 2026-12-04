import { LEAST_PLOT, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Each of the presets, switched from its layout tab: every panel it names is drawn, inside the window, beside its
// neighbours with none on another's cells (where the order ticket waits below the window, its column scrolls to it), and a picture of it is kept for the review (PERPS_FIT_SHOTS, when set).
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

/** The account's value and P&L over each range and its closed trades, which the demo world leaves out (TEST figures). */
async function publishAccount(page) {
  const at = (hours) => new Date(DEMO_NOW - hours * 3_600_000).toISOString();
  // Today's points from 00:00 UTC, the day the desk's day P&L counts from.
  const dayStart = Math.floor(DEMO_NOW / 86_400_000) * 86_400_000;
  const line = (values) => ({
    known: true,
    value: values.map((value, i) => ({ at: new Date(dayStart + i * 45 * 60_000).toISOString(), value })),
  });
  await page.route(/\/api\/v1\/venue\/account-history/, (route) =>
    route.fulfill({
      json: {
        venueId: 'test-venue',
        asOf: at(0),
        value: {
          range: new URL(route.request().url()).searchParams.get('range'),
          asset: 'USDC',
          accountValue: line(['17510.2', '17624.9', '17580.4', '17702.15', '17688.3', '17811.65']),
          pnl: line(['0', '114.7', '70.2', '191.95', '178.1', '301.45']),
        },
      },
    }),
  );
  const closed = [
    ['BTC-PERP', 'long', '212.4'],
    ['ETH-PERP', 'short', '-86.15'],
    ['BTC-PERP', 'short', null],
    ['ETH-PERP', 'long', '1175.2'],
  ].map(([symbol, side, netPnl], i) => ({
    tradeId: `t${i}`,
    symbol,
    side,
    openedAt: at(9 + i * 20),
    closedAt: at(4 + i * 20),
    storedAt: at(0),
    source: 'venue',
    entryPrice: '60000',
    exitPrice: '60100',
    size: '0.5',
    feeAsset: 'USDC',
    realisedPnl: netPnl,
    netPnl,
    venueFees: '0',
    builderFees: '0',
    funding: '0',
    fundingPayments: 0,
    plannedStop: null,
    plannedTarget: null,
    fills: [true, false].map((opening) => ({
      fillId: `f${i}${opening}`,
      filledAt: at(4 + i * 20),
      side: opening ? 'buy' : 'sell',
      price: '60000',
      amount: '0.5',
      venueFee: '0',
      builderFee: '0',
      feeAsset: 'USDC',
      opening,
      split: false,
    })),
    risk: null,
    rMultiple: null,
    rMissing: 'no_stop_when_opened',
    fillIds: [],
    excursion: { interval: '1m', complete: false, mae: null, mfe: null },
    disciplined: { exit: 'no_plan', exitPrice: null, netPnl: null },
    rules: { verdict: netPnl === null ? 'incomplete' : 'no_stop', netPnl, oneR: null, widenedStop: null, dailyLoss: null },
  }));
  const totals = { count: 4, netPnl: '1301.45', netUnknown: 1, disciplinedCount: 0 };
  const none = { actualNetPnlOfDisciplined: '0', disciplinedNetPnl: '0', rulesNetPnl: '0' };
  await page.route(/journal\.closedTrades/, (route) => {
    const data = {
      venue: { id: 'test-venue', name: 'TEST Venue', test: true },
      owner: '0x1',
      subAccount: null,
      since: at(2000),
      asOf: at(0),
      trades: closed,
      totals: { ...totals, ...none },
    };
    return route.fulfill({ json: { result: { data } } });
  });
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
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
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
      // The whole account at a glance: both lines drawn inside their panel with nothing scrolled, every closed trade's
      // result seen, and the day's change equal to the panel's.
      const panel = await page.getByTestId('perps-pnl').boundingBox();
      for (const id of ['perps-pnl-value-line', 'perps-pnl-line']) {
        const line = await page.getByTestId(id).boundingBox();
        expect(line?.height ?? 0, id).toBeGreaterThan(100);
        expect(line.y + line.height, id).toBeLessThanOrEqual(panel.y + panel.height + 0.5);
      }
      await expect(page.getByTestId('perps-pnl-change')).toHaveText('+301.45 USDC');
      const trades = page.getByTestId('perps-closed-trades');
      const box = await trades.boundingBox();
      await expect(trades.locator('[data-cell="net"]')).toHaveText(['+212.40 USDC', '-86.15 USDC', 'Not reported', '+1,175.20 USDC']);
      for (const cell of await trades.locator('[data-cell="net"]').all()) {
        const net = await cell.boundingBox();
        expect(net.x + net.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      }
    }
    // Every chart in the preset draws a plot at least the kit's short canvas high.
    for (const id of preset.panels.filter((one) => one.startsWith('perps-chart'))) {
      const plot = await page.getByTestId(id).getByTestId('pc-host').boundingBox();
      expect(plot?.height ?? 0, id).toBeGreaterThanOrEqual(LEAST_PLOT);
    }
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${preset.tab.toLowerCase().replace(/ /g, '-')}-1440.png` });
  }
});
