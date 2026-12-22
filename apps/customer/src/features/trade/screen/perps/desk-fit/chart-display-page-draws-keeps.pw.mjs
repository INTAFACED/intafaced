import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { closeSettings, deskAt, drawn, host, kept, main, reload, set, settingsAt } from '../testing/chart-settings.test-util.mjs';
import { crosshairMoves, crosshairsSet, sameColour, tokenIn } from '../testing/chart-drawn.test-util.mjs';

useDemoNode();

test('desk at 1440x900: each switch and choice on the chart Display page changes what the chart draws, is kept across a reload, and turns back', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await deskAt(page, 1440, 900);
  expect((await main(page)).type).toBe('Candlestick');

  const zoomOut = async () => {
    const box = await host(page).boundingBox();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
    const newestAt = ({ range, series }) => {
      const newest = series.find((one) => one.type === 'Candlestick').bars.length - 1;
      return ((range.to - newest) / (range.to - range.from + 1)) * box.width;
    };
    const before = await drawn(page);
    const from = before.range;
    await page.mouse.wheel(0, 400);
    await expect.poll(async () => (await drawn(page)).range.from).not.toBe(from.from);
    return Math.abs(newestAt(await drawn(page)) - newestAt(before));
  };
  const anchored = async () => (await drawn(page)).options.timeScale.rightBarStaysOnScroll;
  expect(await anchored()).toBe(false);
  expect(await zoomOut()).toBeGreaterThan(4);
  await set(page, 'chart-display', [['zoom-right', true]]);
  expect(await anchored()).toBe(true);
  expect(await zoomOut()).toBeLessThan(1);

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
  const notSnapped = async () => {
    const moves = await crosshairMoves(host(page));
    const before = await hover();
    await expect.poll(() => crosshairMoves(host(page))).toBeGreaterThan(moves);
    expect((await crosshairsSet(host(page))).length).toBe(before);
  };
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

  const grid = async () => {
    const { vertLines, horzLines } = (await drawn(page)).options.grid;
    return [vertLines.visible, horzLines.visible];
  };
  expect(await grid()).toEqual([false, false]);
  await set(page, 'chart-display', [['gridLines', true]]);
  expect(await grid()).toEqual([true, true]);
  await set(page, 'chart-display', [['gridMode-vertical', true]]);
  expect(await grid()).toEqual([true, false]);
  await set(page, 'chart-display', [['gridMode-horizontal', true]]);
  expect(await grid()).toEqual([false, true]);
  await set(page, 'chart-display', [['gridLines', false]]);
  expect(await grid()).toEqual([false, false]);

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

  const PICKS = [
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
  expect(await looks('color', '--lit-study-3')).toBe(true);
  await set(page, 'chart-display', [['lineColour-pink', true]]);
  await expect.poll(() => looks('color', '--lit-study-2')).toBe(true);
  await set(page, 'chart-display', [['mode-area', true]]);
  await expect.poll(async () => (await main(page)).type).toBe('Area');
  expect(await looks('lineColor', '--lit-study-3')).toBe(true);
  await set(page, 'chart-display', [
    ['areaColour-pink', true],
    ['candleBody', false],
  ]);
  await expect.poll(() => looks('lineColor', '--lit-study-2')).toBe(true);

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
    ['areaColour-pink', true],
  ]);
  await settingsAt(page, 'chart-display');
  for (const [part, side, colour] of [...PICKS, ['other', 'up', 'cyan']])
    await expect(page.getByTestId(`perps-settings-colour-${part}-${side}`), `${part} ${side}`).toHaveAttribute('data-colour', colour);
  await closeSettings(page);
  expect((await main(page)).type).toBe('Area');
  expect(await looks('lineColor', '--lit-study-2')).toBe(true);
  expect(await anchored()).toBe(true);
  expect(await zoomOut()).toBeLessThan(1);
  expect(await grid()).toEqual([false, false]);
  await settingsAt(page, 'chart-display');
  await expect(page.getByTestId('perps-settings-chart-gridMode-both')).toBeDisabled();
  await closeSettings(page);
  await set(page, 'chart-display', [['mode-candles', true]]);
  await expect.poll(async () => (await main(page)).type).toBe('Candlestick');
  expect(await candle()).toMatchObject({ upColor: 'transparent', downColor: 'transparent', borderVisible: false, wickVisible: false });
  for (const [, , , option, token] of PICKS.slice(2)) expect(await looks(option, token), `${option} kept`).toBe(true);
  await snapped('low');

  await settingsAt(page, 'chart-display');
  await page.getByTestId('perps-settings-chart-display-reset').click();
  await expect(page.getByTestId('perps-settings-chart-mode-candles')).toBeChecked();
  await expect(page.getByTestId('perps-settings-chart-zoom-cursor')).toBeChecked();
  await expect(page.getByTestId('perps-settings-chart-snap')).toHaveAttribute('aria-checked', 'false');
  await closeSettings(page);
  await expect.poll(async () => (await main(page)).type).toBe('Candlestick');
  expect(await candle()).toMatchObject({ borderVisible: true, wickVisible: true });
  for (const [, , , option] of PICKS)
    expect(await looks(option, /down/i.test(option) ? '--market-down' : '--market-up'), option).toBe(true);
  expect(await anchored()).toBe(false);
  expect(await grid()).toEqual([false, false]);
  await notSnapped();
});
