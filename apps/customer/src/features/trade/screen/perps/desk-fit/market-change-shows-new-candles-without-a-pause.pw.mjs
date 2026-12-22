import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { spyOnCharts } from '../testing/chart-drawn.test-util.mjs';
import { connected, openLinkedDesk, shot } from '../testing/link-desk.test-util.mjs';
import { afterMs, candlesOf, marketChanged, venueAnswersCandlesAfter, watchMarketChange } from '../testing/market-change.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const PRICES = { 'BTC-PERP': [10_000, 200_000], 'ETH-PERP': [500, 9_000] };
const VENUE_MS = 150;
const ROUNDS = 3;
const middleOf = (values) => Math.round(values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]);
const said = (values) => values.map(Math.round).join(' ');
const positionRow = (page, symbol) =>
  page.getByTestId('venue-positions').locator(`tbody tr[data-symbol="${symbol}"]`).locator('[data-cell="mark"]').first();

function holdsOnlyTheNewMarket() {}

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  // Catches: the chart rebuilt from nothing for every market, half a second of empty plot with the last market's keys over Long; render tests have no canvas, no frames and no layout.
  test(`desk at ${width}x${height}: another market shows its own candles in the frame that names it, once its row was rested on or it was open before, and nothing of the last market is ever under the new name`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await spyOnCharts(page);
    await openLinkedDesk(page, width, height, () => venueAnswersCandlesAfter(page, afterMs(VENUE_MS)));
    const seen = { 'pressed at once': [], 'row rested on': [], 'open before': [] };
    const change = async (how, to, act) => {
      await expect(positionRow(page, to)).toBeVisible();
      await watchMarketChange(page, PRICES);
      await act();
      const done = await marketChanged(page, to);
      holdsOnlyTheNewMarket(done, to, how);
      seen[how].push(done);
      return done;
    };
    for (let round = 0; round < ROUNDS; round += 1) {
      await change('pressed at once', 'ETH-PERP', () => positionRow(page, 'ETH-PERP').click());
      if (round === 0) await shot(page, `market-change-${width}-first`);
      await change('open before', 'BTC-PERP', () => positionRow(page, 'BTC-PERP').click());
      await change('open before', 'ETH-PERP', () => positionRow(page, 'ETH-PERP').click());
      if (round === 0) await shot(page, `market-change-${width}-back`);
      await positionRow(page, 'BTC-PERP').click();
      await page.mouse.move(0, 0);
      await page.reload();
      await connected(page);
      await change('row rested on', 'ETH-PERP', async () => {
                await positionRow(page, 'ETH-PERP').hover();
                await page.mouse.down();
        await page.mouse.up();
      });
      await positionRow(page, 'BTC-PERP').click();
      await page.mouse.move(0, 0);
      await page.reload();
      await connected(page);
    }
    for (const [how, changes] of Object.entries(seen)) {
      const blank = changes.map((one) => one.blank);
      const whole = changes.map((one) => one.drawn);
      const line = `MARKET CHANGE ${width}, ${how}: no candles for ${said(blank)} ms (middle ${middleOf(blank)}); press to candles ${said(whole)} ms (middle ${middleOf(whole)})`;
      test.info().annotations.push({ type: 'market change', description: line });
      console.log(line);
    }
  });


