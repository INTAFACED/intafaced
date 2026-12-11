import { expect, test } from '@playwright/test';
import { drawnChart, mainSeries, spyOnCharts } from '../testing/chart-drawn.test-util.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

/** A drawn bar as the library holds it, compared by its time and its four prices. */
const barOf = (bar) => `${bar.time}:${bar.open}:${bar.high}:${bar.low}:${bar.close}`;

// Issue 13043 (J-charts-desk-08 #5 moving onto the desk): "Starts bar replay 100 bars back at 4x → The chart moves forward
// one bar at a time; the real data is untouched". From the chart's menu a person starts a replay 100 bars back at 4x: the
// library's own main series is cut 100 bars back and grows one bar at a time, each bar the venue's own; Step moves exactly
// one bar; Exit draws every bar the venue answered again, unchanged. A start deeper than the bars loaded is refused in
// words and cuts nothing. At a phone and at a laptop.
for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: bar replay cuts the chart 100 bars back and moves it forward one bar at a time, leaving the venue's bars untouched`, async ({
    page,
  }) => {
    await spyOnCharts(page);
    await openDesk(page, width, height);
    const chart = page.getByTestId('perps-chart');
    const host = chart.getByTestId('pc-host');
    await chart.getByTestId('perps-chart-interval').click();
    await page.getByTestId('perps-chart-interval-1h').click();
    await expect.poll(async () => mainSeries(await drawnChart(host))?.bars.length ?? 0).toBeGreaterThan(150);
    const venueBars = mainSeries(await drawnChart(host)).bars.map(barOf);
    const total = venueBars.length;
    const drawn = async () => mainSeries(await drawnChart(host)).bars.map(barOf);

    await chart.getByRole('button', { name: 'Panel menu' }).click();
    await page.getByTestId('perps-chart-bar-replay').click();
    const form = chart.getByRole('form', { name: 'Bar replay' });
    const back = form.getByRole('spinbutton', { name: 'Bars back' });
    const start = async (bars, speed) => {
      await back.fill(String(bars));
      await form.getByRole('combobox', { name: 'Speed' }).selectOption(speed);
      await form.getByRole('button', { name: 'Start', exact: true }).click();
    };
    const note = chart.getByTestId('perps-chart-replay-note');

    // Deeper than the bars loaded: refused in words, and the chart is not cut.
    await start(total, '4');
    await expect(note).toHaveText(
      `Only ${total} bars are loaded, so replay can start at most ${total - 1} bars back. Drag the chart back to load more.`,
    );
    expect(await drawn()).toEqual(venueBars);

    // 100 bars back at 4x: the library holds the venue's bars up to the cut.
    await start(100, '4');
    const replay = chart.getByTestId('perps-chart-replay');
    const position = chart.getByTestId('perps-chart-replay-position');
    await expect(position).toHaveText(`Replay: bar ${total - 100} of ${total}`);
    await expect.poll(async () => (await drawn()).length).toBe(total - 100);
    expect(await drawn()).toEqual(venueBars.slice(0, total - 100));
    await expect(replay.getByRole('combobox', { name: 'Speed' })).toHaveValue('4');

    // Play: the chart moves forward bar by bar, each bar the venue's own at its place.
    await replay.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(async () => (await drawn()).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(total - 100 + 4);
    await replay.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(replay).toHaveAttribute('data-playing', 'false');
    const paused = await drawn();
    expect(paused.length).toBeLessThan(total);
    expect(paused).toEqual(venueBars.slice(0, paused.length));
    await expect(position).toHaveText(`Replay: bar ${paused.length} of ${total}`);

    // Step: exactly one bar more.
    await replay.getByRole('button', { name: 'Step', exact: true }).click();
    await expect(position).toHaveText(`Replay: bar ${paused.length + 1} of ${total}`);
    await expect.poll(async () => (await drawn()).length).toBe(paused.length + 1);
    expect(await drawn()).toEqual(venueBars.slice(0, paused.length + 1));

    // Exit: every bar the venue answered is drawn again, untouched.
    await replay.getByRole('button', { name: 'Exit replay', exact: true }).click();
    await expect.poll(async () => (await drawn()).length).toBe(total);
    expect(await drawn()).toEqual(venueBars);
    await expect(replay).toHaveAttribute('data-replaying', 'false');
  });
}
