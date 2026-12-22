import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { chart, closeSettings, deskAt, drawn, host, kept, main, reload, set, settingsAt } from '../testing/chart-settings.test-util.mjs';
import { mainSeries } from '../testing/chart-drawn.test-util.mjs';

useDemoNode();

let priceRow = null;
const lineDrawn = async (page) => {
  const label = chart(page).getByTestId('chart-last-price');
  priceRow = (await label.isVisible()) ? ((await label.boundingBox()) ?? priceRow) : priceRow;
  const clip = { x: Math.round(priceRow.x) - 36, y: Math.round(priceRow.y) + 1, width: 30, height: 18 };
  const png = await page.screenshot({ clip, animations: 'disabled' });
  return page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    pen.drawImage(bitmap, 0, 0);
    const { data } = pen.getImageData(0, 0, bitmap.width, bitmap.height);
    const rows = Array.from({ length: bitmap.height }, () => 0);
    for (let i = 0; i < data.length; i += 4)
      if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 40)
        rows[Math.floor(i / 4 / bitmap.width)] += 1;
    return Math.max(...rows) >= 6 && rows.filter((coloured) => coloured > 0).length <= 2;
  }, png.toString('base64'));
};

test('desk at 1440x900: each switch and choice on the chart Price and Data pages changes what the chart draws, is kept across a reload, and turns back', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await deskAt(page, 1440, 900);

  const lines = async () => (await main(page)).lines.map((l) => [l.title, l.price]);
  const extremes = async () => {
    const { bars } = await main(page);
    return [
      ['High', Math.max(...bars.map((b) => b.high))],
      ['Low', Math.min(...bars.map((b) => b.low))],
    ];
  };
  const highLow = async () => (await lines()).filter(([title]) => title === 'High' || title === 'Low');
  expect(await highLow()).toEqual([]);
  await set(page, 'chart-price', [['highLow-on', true]]);
  await expect.poll(highLow).toEqual(await extremes());

  const last = chart(page).getByTestId('chart-last-price');
  const marks = async () => {
    const name = chart(page).locator('.chart-last-name > span').filter({ visible: true });
    return { line: await lineDrawn(page), label: await last.isVisible(), name: (await name.count()) ? await name.innerText() : '' };
  };
  await expect(last).toBeVisible();
  await expect.poll(marks).toEqual({ line: true, label: true, name: '' });
  await set(page, 'chart-price', [['mainPriceLine', false]]);
  await expect.poll(marks).toEqual({ line: false, label: true, name: '' });
  await set(page, 'chart-price', [['mainPriceLabel', false]]);
  await expect.poll(marks).toEqual({ line: false, label: false, name: '' });
  await set(page, 'chart-price', [
    ['mainPriceLabel', true],
    ['mainName', true],
  ]);
  await expect.poll(marks).toEqual({ line: false, label: true, name: 'BTC-PERP' });
  await settingsAt(page, 'chart-price');
  await page.getByTestId('perps-settings-chart-mainMarkers').click();
  for (const id of ['mainPriceLine', 'mainPriceLabel', 'mainName'])
    await expect(page.getByTestId(`perps-settings-chart-${id}`)).toBeDisabled();
  await closeSettings(page);
  await expect.poll(marks).toEqual({ line: false, label: false, name: '' });
  await set(page, 'chart-price', [['mainMarkers', true]]);
  await expect.poll(marks).toEqual({ line: false, label: true, name: 'BTC-PERP' });

  const countdown = chart(page).getByRole('timer');
  await expect(countdown).toBeVisible();
  await set(page, 'chart-price', [['countdown', false]]);
  await expect(countdown).toHaveCount(0);
  await set(page, 'chart-price', [['countdown', true]]);
  await expect(countdown).toBeVisible();

  const tool = async (name) => {
    const key = chart(page).getByRole('button', { name, exact: true });
    if ((await key.getAttribute('aria-expanded')) !== 'true') await key.click();
    return key;
  };
  let key = await tool('Comparisons');
  await page.getByRole('button', { name: 'Add symbol', exact: true }).click();
  await page.getByRole('textbox', { name: 'Find a market to compare' }).fill('ETH');
  await page.getByRole('button', { name: 'ETH-PERP', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove ETH-PERP', exact: true })).toBeVisible();
  await key.click();
  key = await tool('Indicators');
  await page.getByRole('button', { name: 'Add indicator', exact: true }).click();
  await page.getByRole('button', { name: 'Add Simple moving average', exact: true }).click();
  await page.keyboard.press('Escape');
  if ((await key.getAttribute('aria-expanded')) === 'true') await key.click();
  const lineOf = async (compared) => {
    const now = await drawn(page);
    const bars = mainSeries(now).bars.length;
    const found = now.series.filter((s) => s.type === 'Line' && s.bars.length === (compared ? bars : bars - 19));
    expect(found, compared ? 'the compared market' : 'the indicator').toHaveLength(1);
    const { priceLineVisible, lastValueVisible, title } = found[0].options;
    return { line: priceLineVisible, label: lastValueVisible, name: title };
  };
  const compared = () => lineOf(true);
  const study = () => lineOf(false);
  const bothDrawn = async () => (await drawn(page)).series.filter((s) => s.type === 'Line' && s.bars.length > 0).length;
  await expect.poll(bothDrawn, { timeout: 20_000 }).toBe(2);
  expect(await compared()).toEqual({ line: false, label: true, name: '' });
  expect(await study()).toMatchObject({ line: false, label: false });
  await set(page, 'chart-price', [
    ['comparePriceLine', true],
    ['comparePriceLabel', false],
    ['compareName', true],
  ]);
  await expect.poll(compared).toEqual({ line: true, label: false, name: 'ETH-PERP' });
  await settingsAt(page, 'chart-price');
  for (const id of ['studyLastLine', 'studyLastLabel']) await expect(page.getByTestId(`perps-settings-chart-${id}`)).toBeDisabled();
  await closeSettings(page);
  await set(page, 'chart-price', [
    ['studyMarkers', true],
    ['studyLastLine', true],
  ]);
  await expect.poll(study).toMatchObject({ line: true, label: false });
  await set(page, 'chart-price', [['studyLastLabel', true]]);
  await expect.poll(study).toMatchObject({ line: true, label: true });
  await set(page, 'chart-price', [
    ['compareMarkers', false],
    ['studyMarkers', false],
  ]);
  await expect.poll(compared).toEqual({ line: false, label: false, name: '' });
  await expect.poll(study).toMatchObject({ line: false, label: false });
  await set(page, 'chart-price', [
    ['compareMarkers', true],
    ['studyMarkers', true],
  ]);
  await expect.poll(compared).toEqual({ line: true, label: false, name: 'ETH-PERP' });
  await expect.poll(study).toMatchObject({ line: true, label: true });

  await settingsAt(page, 'chart-price');
  await expect(page.getByTestId('perps-settings-chart-showName'), 'a switch that changes nothing is not offered').toHaveCount(0);
  await closeSettings(page);

  const scale = async () => {
    const { visible, mode } = (await drawn(page)).options.rightPriceScale;
    return { visible, log: mode === 1 };
  };
  expect(await scale()).toEqual({ visible: true, log: false });
  await set(page, 'chart-price', [['logScale', true]]);
  expect(await scale()).toEqual({ visible: true, log: true });
  await set(page, 'chart-price', [['priceScale', false]]);
  expect(await scale()).toEqual({ visible: false, log: true });

  const legend = chart(page).getByTestId('pc-legend');
  const TIME = /(?:Today|Yesterday|\d{1,2} [A-Z][a-z]{2}(?: \d{4})?), \d{2}:\d{2}/;
  await expect(legend).toContainText(TIME);
  await expect(legend.locator('.lt-signed')).toHaveCount(1);
  expect((await drawn(page)).options.timeScale.visible).toBe(true);
  await set(page, 'chart-data', [['showTime', false]]);
  await expect(legend).not.toContainText(TIME);
  await set(page, 'chart-data', [['showChange', false]]);
  await expect(legend.locator('.lt-signed')).toHaveCount(0);
  await set(page, 'chart-data', [['timeScale', false]]);
  expect((await drawn(page)).options.timeScale.visible).toBe(false);

  await reload(page);
  await kept(page, 'chart-price', [
    ['highLow-on', true],
    ['mainMarkers', true],
    ['mainPriceLine', false],
    ['mainPriceLabel', true],
    ['mainName', true],
    ['countdown', true],
    ['compareMarkers', true],
    ['comparePriceLine', true],
    ['comparePriceLabel', false],
    ['compareName', true],
    ['studyMarkers', true],
    ['studyLastLine', true],
    ['studyLastLabel', true],
    ['priceScale', false],
    ['logScale', true],
  ]);
  await kept(page, 'chart-data', [
    ['showTime', false],
    ['showChange', false],
    ['timeScale', false],
  ]);
  await expect.poll(highLow).toEqual(await extremes());
  await expect.poll(bothDrawn, { timeout: 20_000 }).toBe(2);
  await expect.poll(compared).toEqual({ line: true, label: false, name: 'ETH-PERP' });
  await expect.poll(study).toMatchObject({ line: true, label: true });
  expect(await scale()).toEqual({ visible: false, log: true });
  await expect(legend).not.toContainText(TIME);
  await expect(legend.locator('.lt-signed')).toHaveCount(0);
  expect((await drawn(page)).options.timeScale.visible).toBe(false);
  await expect(countdown).toHaveCount(0);
  await set(page, 'chart-price', [['priceScale', true]]);
  await expect(countdown).toBeVisible();
  await expect.poll(marks).toEqual({ line: false, label: true, name: 'BTC-PERP' });

  for (const tab of ['chart-price', 'chart-data']) {
    await settingsAt(page, tab);
    await page.getByTestId(`perps-settings-${tab}-reset`).click();
    await expect(
      page.getByTestId(tab === 'chart-price' ? 'perps-settings-chart-highLow-off' : 'perps-settings-chart-showTime'),
    ).toBeChecked();
    await closeSettings(page);
  }
  await expect.poll(highLow).toEqual([]);
  await expect.poll(marks).toEqual({ line: true, label: true, name: '' });
  await expect(countdown).toBeVisible();
  await expect.poll(compared).toEqual({ line: false, label: true, name: '' });
  await expect.poll(study).toMatchObject({ line: false, label: false });
  expect(await scale()).toEqual({ visible: true, log: false });
  await expect(legend).toContainText(TIME);
  await expect(legend.locator('.lt-signed')).toHaveCount(1);
  expect((await drawn(page)).options.timeScale.visible).toBe(true);
});

// Catches: the countdown switched on draws nothing while the chart is zoomed or dragged back; the case above only reads it at the newest candle.
test('desk at 1440x900: zoomed in on past candles, the countdown to the next candle still shows on the price scale when switched on (#15306)', async ({
  page,
}) => {
  await deskAt(page, 1440, 900);
  const plot = await host(page).boundingBox();
  await page.mouse.move(plot.x + plot.width * 0.2, plot.y + plot.height * 0.5);
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, -240);
      return (await drawn(page)).range.to - (await main(page)).bars.length;
    })
    .toBeLessThan(-2);

  const countdown = chart(page).getByRole('timer');
  await expect(countdown).toBeVisible();
  await expect(countdown).toHaveText(/^(?:\d+:)?\d{2}:\d{2}$/);
  const at = await countdown.boundingBox();
  expect(at.y).toBeGreaterThanOrEqual(plot.y);
  expect(at.y + at.height).toBeLessThanOrEqual(plot.y + plot.height);
  await set(page, 'chart-price', [['countdown', false]]);
  await expect(countdown).toHaveCount(0);
});
