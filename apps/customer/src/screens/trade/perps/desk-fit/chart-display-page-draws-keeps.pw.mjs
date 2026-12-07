import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { closeSettings, deskAt, drawn, host, kept, main, reload, set, settingsAt } from '../testing/chart-settings.test-util.mjs';
import { crosshairMoves, crosshairsSet, sameColour, tokenIn } from '../testing/chart-drawn.test-util.mjs';

useDemoNode();

// Issue 13831: the chart settings pages (Display, Price, Data, Trading) hold about thirty switches, and only two were ever
// pressed in a browser. At a 1440x900 computer the person turns each switch and choice on the Display page: the chart
// draws the change (read back from the chart library's own objects, testing/chart-drawn.test-util.mjs); one reload finds
// every change kept (the account's desk settings record, answered in memory); the page's Reset turns them all back and
// the chart draws as before. The Price
// and Data pages: chart-price-data-pages-draw-keep.pw.mjs; the Trading page's lines are the person's own orders and
// position, pressed on a real TEST position and resting orders on the stack's TEST venue
// (apps/customer/tests/real-app/chart-settings-trading.pw.mjs), with Show alerts; the phone:
// phone-chart-settings-pages-whole.pw.mjs.

test('desk at 1440x900: each switch and choice on the chart Display page changes what the chart draws, is kept across a reload, and turns back', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await deskAt(page, 1440, 900);
  expect((await main(page)).type).toBe('Candlestick');

  // ── Zoom ──
  // Zooming out with the pointer at the plot's first fifth: anchored on the cursor, the newest bar's end of the view moves;
  // anchored on the right, it stays.
  const zoomOut = async () => {
    const box = await host(page).boundingBox();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
    const from = (await drawn(page)).range;
    await page.mouse.wheel(0, 400);
    await expect.poll(async () => (await drawn(page)).range.from).not.toBe(from.from);
    return Math.abs((await drawn(page)).range.to - from.to);
  };
  const anchored = async () => (await drawn(page)).options.timeScale.rightBarStaysOnScroll;
  expect(await anchored()).toBe(false);
  expect(await zoomOut()).toBeGreaterThan(0.5);
  await set(page, 'chart-display', [['zoom-right', true]]);
  expect(await anchored()).toBe(true);
  expect(await zoomOut()).toBeLessThan(0.01);

  // ── Crosshair snap and its target ──
  // The pointer over a bar of the plot: with snap off the app sets no crosshair; on (as a fresh desk starts, on the open),
  // it sets the crosshair on the bar's open, close, high or low, the one picked, or on the nearest of the four.
  let at = 0;
  const hover = async () => {
    const box = await host(page).boundingBox();
    at = (at + 1) % 5;
    const before = (await crosshairsSet(host(page))).length;
    await page.mouse.move(box.x + box.width * (0.55 + at * 0.02), box.y + box.height * 0.35);
    await page.mouse.move(box.x + box.width * (0.55 + at * 0.02) + 1, box.y + box.height * 0.35 + 1);
    return before;
  };
  const snapped = async (target) => {
    const before = await hover();
    await expect.poll(async () => (await crosshairsSet(host(page))).length, target).toBeGreaterThan(before);
    const { price, time } = (await crosshairsSet(host(page))).at(-1);
    const bar = (await main(page)).bars.find((b) => b.time === time);
    expect(bar, `a bar at ${time}`).toBeTruthy();
    expect(new Set([bar.open, bar.high, bar.low, bar.close]).size, 'a bar whose four prices are not all one').toBeGreaterThan(1);
    if (target === 'ohlc') expect([bar.open, bar.high, bar.low, bar.close]).toContain(price);
    else expect(price, target).toBe(bar[target]);
  };
  // The library has raised the pointer's move, and the app has answered it, setting no crosshair of its own.
  const notSnapped = async () => {
    const moves = await crosshairMoves(host(page));
    const before = await hover();
    await expect.poll(() => crosshairMoves(host(page))).toBeGreaterThan(moves);
    expect((await crosshairsSet(host(page))).length).toBe(before);
  };
  await snapped('open');
  await set(page, 'chart-display', [['snap', false]]);
  await notSnapped();
  await settingsAt(page, 'chart-display');
  for (const target of ['open', 'close', 'ohlc', 'high', 'low'])
    await expect(page.getByTestId(`perps-settings-chart-snapTo-${target}`)).toBeDisabled();
  await closeSettings(page);
  await set(page, 'chart-display', [['snap', true]]);
  await snapped('open');
  for (const target of ['close', 'ohlc', 'high', 'low']) {
    await set(page, 'chart-display', [[`snapTo-${target}`, true]]);
    await snapped(target);
  }

  // ── Gridlines and their directions ──
  const grid = async () => {
    const { vertLines, horzLines } = (await drawn(page)).options.grid;
    return [vertLines.visible, horzLines.visible];
  };
  expect(await grid()).toEqual([true, true]);
  await set(page, 'chart-display', [['gridMode-vertical', true]]);
  expect(await grid()).toEqual([true, false]);
  await set(page, 'chart-display', [['gridMode-horizontal', true]]);
  expect(await grid()).toEqual([false, true]);
  await set(page, 'chart-display', [['gridLines', false]]);
  expect(await grid()).toEqual([false, false]);

  // ── The candle's body, border and wicks ──
  const candle = async () => (await main(page)).options;
  const looks = async (option, token) => sameColour(page, (await candle())[option], await tokenIn(host(page), token));
  expect(await candle()).toMatchObject({ borderVisible: true, wickVisible: true });
  expect(await looks('upColor', '--market-up')).toBe(true);
  expect(await looks('downColor', '--market-down')).toBe(true);
  await set(page, 'chart-display', [['candleBody', false]]);
  expect(await candle()).toMatchObject({ upColor: 'transparent', downColor: 'transparent', borderVisible: true, wickVisible: true });
  await set(page, 'chart-display', [['candleBorder', false]]);
  expect(await candle()).toMatchObject({ borderVisible: false, wickVisible: true });
  await set(page, 'chart-display', [['candleWick', false]]);
  expect(await candle()).toMatchObject({ borderVisible: false, wickVisible: false });
  await set(page, 'chart-display', [['candleBody', true]]);
  expect(await looks('upColor', '--market-up')).toBe(true);

  // ── Each part's up and down colour, picked from its grid of the app's colours ──
  const PICKS = [
    // part, side, colour, the library's option, the role token behind the colour (chart-look.ts CANDLE_COLOUR_TOKEN)
    ['body', 'up', 'amber', 'upColor', '--lit-study-1'],
    ['body', 'down', 'white', 'downColor', '--lit-text-1'],
    ['border', 'up', 'cyan', 'borderUpColor', '--lit-study-3'],
    ['border', 'down', 'pink', 'borderDownColor', '--lit-study-2'],
    ['wick', 'up', 'lime', 'wickUpColor', '--lit-text-1'],
    ['wick', 'down', 'amber', 'wickDownColor', '--lit-study-1'],
  ];
  await settingsAt(page, 'chart-display');
  for (const [part, side, colour, option, token] of PICKS) {
    expect(await looks(option, token), `${part} ${side} before`).toBe(false);
    await page.getByTestId(`perps-settings-colour-${part}-${side}`).click();
    await page.getByTestId('perps-settings-colour-grid').getByTestId(`perps-settings-colour-${colour}`).click();
    await expect(page.getByTestId(`perps-settings-colour-${part}-${side}`)).toHaveAttribute('data-colour', colour);
    await expect.poll(() => looks(option, token), `${part} ${side} ${colour}`).toBe(true);
  }
  await closeSettings(page);

  // ── The chart type, and the colour each type is drawn in ──
  // Bars in the app's up and down, then with the "other chart types" pair's up picked, then in one picked colour; a line
  // and an area in their own picked colours.
  await set(page, 'chart-display', [['mode-bars', true]]);
  await expect.poll(async () => (await main(page)).type).toBe('Bar');
  expect(await looks('upColor', '--market-up')).toBe(true);
  expect(await looks('downColor', '--market-down')).toBe(true);
  await settingsAt(page, 'chart-display');
  await page.getByTestId('perps-settings-colour-other-up').click();
  await page.getByTestId('perps-settings-colour-grid').getByTestId('perps-settings-colour-cyan').click();
  await closeSettings(page);
  await expect.poll(() => looks('upColor', '--lit-study-3')).toBe(true);
  expect(await looks('downColor', '--market-down')).toBe(true);
  await set(page, 'chart-display', [['barColour-amber', true]]);
  await expect.poll(() => looks('upColor', '--lit-study-1')).toBe(true);
  expect(await looks('downColor', '--lit-study-1')).toBe(true);
  await set(page, 'chart-display', [['mode-line', true]]);
  await expect.poll(async () => (await main(page)).type).toBe('Line');
  expect(await looks('color', '--lit-text-1')).toBe(true);
  await set(page, 'chart-display', [['lineColour-pink', true]]);
  await expect.poll(() => looks('color', '--lit-study-2')).toBe(true);
  await set(page, 'chart-display', [['mode-area', true]]);
  await expect.poll(async () => (await main(page)).type).toBe('Area');
  expect(await looks('lineColor', '--lit-text-1')).toBe(true);
  await set(page, 'chart-display', [
    ['areaColour-cyan', true],
    ['candleBody', false],
  ]);
  await expect.poll(() => looks('lineColor', '--lit-study-3')).toBe(true);

  // ── One reload: every change is kept ──
  await reload(page);
  await kept(page, 'chart-display', [
    ['zoom-right', true],
    ['snap', true],
    ['snapTo-low', true],
    ['gridLines', false],
    ['gridMode-horizontal', true],
    ['candleBody', false],
    ['candleBorder', false],
    ['candleWick', false],
    ['mode-area', true],
    ['areaColour-cyan', true],
  ]);
  await settingsAt(page, 'chart-display');
  for (const [part, side, colour] of [...PICKS, ['other', 'up', 'cyan']])
    await expect(page.getByTestId(`perps-settings-colour-${part}-${side}`), `${part} ${side}`).toHaveAttribute('data-colour', colour);
  await closeSettings(page);
  expect((await main(page)).type).toBe('Area');
  expect(await looks('lineColor', '--lit-study-3')).toBe(true);
  expect(await anchored()).toBe(true);
  expect(await zoomOut()).toBeLessThan(0.01);
  expect(await grid()).toEqual([false, false]);
  await settingsAt(page, 'chart-display');
  await expect(page.getByTestId('perps-settings-chart-gridMode-both')).toBeDisabled();
  await closeSettings(page);
  // Candles again: their parts drawn as kept, none of body, border or wick, in the colours picked.
  await set(page, 'chart-display', [['mode-candles', true]]);
  await expect.poll(async () => (await main(page)).type).toBe('Candlestick');
  expect(await candle()).toMatchObject({ upColor: 'transparent', downColor: 'transparent', borderVisible: false, wickVisible: false });
  for (const [, , , option, token] of PICKS.slice(2)) expect(await looks(option, token), `${option} kept`).toBe(true);
  await snapped('low');

  // ── Display's Reset turns every one back: the chart draws as it did before any was turned ──
  await settingsAt(page, 'chart-display');
  await page.getByTestId('perps-settings-chart-display-reset').click();
  await expect(page.getByTestId('perps-settings-chart-mode-candles')).toBeChecked();
  await expect(page.getByTestId('perps-settings-chart-zoom-cursor')).toBeChecked();
  await expect(page.getByTestId('perps-settings-chart-snap')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('perps-settings-chart-snapTo-open')).toBeChecked();
  await closeSettings(page);
  await expect.poll(async () => (await main(page)).type).toBe('Candlestick');
  expect(await candle()).toMatchObject({ borderVisible: true, wickVisible: true });
  for (const [, , , option] of PICKS)
    expect(await looks(option, /down/i.test(option) ? '--market-down' : '--market-up'), option).toBe(true);
  expect(await anchored()).toBe(false);
  expect(await grid()).toEqual([true, true]);
  await snapped('open');
});
