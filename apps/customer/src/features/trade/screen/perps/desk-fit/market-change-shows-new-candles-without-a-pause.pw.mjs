import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { spyOnCharts } from '../testing/chart-drawn.test-util.mjs';
import { openLinkedDesk, shot } from '../testing/link-desk.test-util.mjs';
import { marketChanged, venueAnswersCandlesAfter, watchMarketChange } from '../testing/market-change.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const PRICES = { 'BTC-PERP': [10_000, 200_000], 'ETH-PERP': [500, 9_000] };
const VENUE_MS = 150;
const middleOf = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const positionRow = (page, symbol) =>
  page.getByTestId('venue-positions').locator(`tbody tr[data-symbol="${symbol}"]`).locator('[data-cell="mark"]').first();

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: market change timing`, async ({ page }) => {
    test.setTimeout(240_000);
    await spyOnCharts(page);
    await openLinkedDesk(page, width, height, () => venueAnswersCandlesAfter(page, VENUE_MS));
    const seen = [];
    for (const to of ['ETH-PERP', 'BTC-PERP', 'ETH-PERP', 'BTC-PERP', 'ETH-PERP', 'BTC-PERP']) {
      await expect(positionRow(page, to)).toBeVisible();
      await watchMarketChange(page, to, PRICES);
      await positionRow(page, to).click();
      const change = await marketChanged(page, to);
      seen.push(change);
      await shot(page, `market-change-${width}-${seen.length}`);
    }
    const round = (n) => Math.round(n);
    console.log(
      `MARKET CHANGE ${width}: blank ${seen.map((one) => round(one.blank)).join(' ')} ms, middle ${round(middleOf(seen.map((one) => one.blank)))}; press to candles ${seen
        .map((one) => round(one.drawn))
        .join(' ')} ms, middle ${round(middleOf(seen.map((one) => one.drawn)))}; press to name ${seen.map((one) => round(one.named)).join(' ')}`,
    );
    console.log(
      `MARKET CHANGE ${width}: frames with a key covered ${seen.map((one) => one.renamed.filter((frame) => frame.covered).length).join(' ')}; odd frames ${JSON.stringify(
        seen.map((one) => [...new Set(one.renamed.map((frame) => JSON.stringify([frame.candles, frame.lines, frame.marks, frame.ticket])))]),
      )}`,
    );
  });
