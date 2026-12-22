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

function holdsOnlyTheNewMarket({ renamed }, to, how) {
  const only = (list) => list.every((one) => one === to);
  for (const frame of renamed) {
    const told = `${how}: ${JSON.stringify(frame)}`;
    expect(frame.candles === null || frame.candles === to, `candles of the market named, ${told}`).toBe(true);
    expect(only(frame.lines), `lines of the market named, ${told}`).toBe(true);
    expect(only(frame.marks), `position keys of the market named, ${told}`).toBe(true);
    expect(frame.ticket, `the ticket on the market named, ${told}`).toBe(to);
    expect(frame.covered, `Long and Short uncovered, ${told}`).toBe(false);
    expect(frame.samePlot, `the plot stays in its place, ${told}`).toBe(true);
  }
}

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
        const read = candlesOf(page, 'ETH-PERP');
        await positionRow(page, 'ETH-PERP').hover();
        await (await read).finished();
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
    for (const how of ['row rested on', 'open before'])
      for (const { renamed } of seen[how])
        expect(renamed[0].candles, `${how}: candles in the first frame with the new name`).not.toBeNull();
  });

// Catches: the last market's candles left on the plot, or the plot gone, while a slow venue is asked for the next one; the timed check above only sees fast answers.
test('desk at 1440x900: while a slow venue is asked for the next market, the plot stays, empty, and says so', async ({ page }) => {
  await spyOnCharts(page);
  let answer;
  const held = new Promise((done) => {
    answer = done;
  });
  await openLinkedDesk(page, 1440, 900, () => venueAnswersCandlesAfter(page, (symbol) => (symbol === 'ETH-PERP' ? held : undefined)));
  await watchMarketChange(page, PRICES);
  await positionRow(page, 'ETH-PERP').click();
  const chart = page.getByTestId('perps-chart');
  await expect(chart.locator('input.chart-symbol')).toHaveValue('ETH-PERP');
  await expect(chart.locator('.chart-reading')).toBeVisible();
  await expect(chart.getByTestId('pc-host')).toHaveAttribute('data-bars', '0');
  await page.mouse.move(0, 0);
  await shot(page, 'market-change-1440-slow-venue');
  answer();
  holdsOnlyTheNewMarket(await marketChanged(page, 'ETH-PERP'), 'ETH-PERP', 'slow venue');
});
