import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { chart, closeSettings, deskAt, drawn, kept, main, reload, set, settingsAt } from '../testing/chart-settings.test-util.mjs';
import { mainSeries } from '../testing/chart-drawn.test-util.mjs';

useDemoNode();

// Issue 13831: at a 1440x900 computer the person turns each switch and choice on the chart Price and Data pages: high and
// low, the main market's price line, label and name, the candle countdown, a compared market's line, label and name, an
// indicator's last value line and label, the price and log scales, the readout's time and change, and the time scale. The
// chart draws each change (read back from the chart library's own objects, testing/chart-drawn.test-util.mjs); one reload
// finds every change kept; each page's Reset turns them back and the chart draws as before. The symbol name, which the desk's chart does not draw, is shown off
// with why. The Display page: chart-display-page-draws-keeps.pw.mjs.

test('desk at 1440x900: each switch and choice on the chart Price and Data pages changes what the chart draws, is kept across a reload, and turns back', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await deskAt(page, 1440, 900);

  // ── Price: high and low ──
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

  // ── Price: the main market's price line, price label and name on its label ──
  const marks = async () => {
    const { priceLineVisible, lastValueVisible, title } = (await main(page)).options;
    return { line: priceLineVisible, label: lastValueVisible, name: title };
  };
  expect(await marks()).toEqual({ line: true, label: true, name: '' });
  await set(page, 'chart-price', [['mainPriceLine', false]]);
  expect(await marks()).toEqual({ line: false, label: true, name: '' });
  await set(page, 'chart-price', [['mainPriceLabel', false]]);
  expect(await marks()).toEqual({ line: false, label: false, name: '' });
  await set(page, 'chart-price', [
    ['mainPriceLabel', true],
    ['mainName', true],
  ]);
  expect(await marks()).toEqual({ line: false, label: true, name: 'BTC-PERP' });
  // Main market off: none of the three is drawn, and its three ticks wait, disabled, for it.
  await settingsAt(page, 'chart-price');
  await page.getByTestId('perps-settings-chart-mainMarkers').click();
  for (const id of ['mainPriceLine', 'mainPriceLabel', 'mainName'])
    await expect(page.getByTestId(`perps-settings-chart-${id}`)).toBeDisabled();
  await closeSettings(page);
  expect(await marks()).toEqual({ line: false, label: false, name: '' });
  await set(page, 'chart-price', [['mainMarkers', true]]);
  expect(await marks()).toEqual({ line: false, label: true, name: 'BTC-PERP' });

  // ── Price: the countdown to the candle's close ──
  const countdown = chart(page).getByRole('timer');
  await expect(countdown).toHaveCount(0);
  await set(page, 'chart-price', [['countdown', true]]);
  await expect(countdown).toBeVisible();

  // ── Price: a compared market's line, label and name, and an indicator's last value line and label ──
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
  // ETH-PERP's line has a point for each of the chart's bars; the 20-bar moving average starts on the 20th bar.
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
  // Compared markets and indicators off: neither draws a line or a label; on again, each as set.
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

  // ── Price: the symbol name the desk's chart does not draw: shown off, with why, never pretending ──
  await settingsAt(page, 'chart-price');
  const showName = page.getByTestId('perps-settings-chart-showName');
  await expect(showName).toBeDisabled();
  await expect(showName).toHaveAttribute('aria-checked', 'false');
  await expect(showName.locator('.lo-order-sublabel')).not.toBeEmpty();
  await closeSettings(page);

  // ── Price: the price scale and the log scale ──
  const scale = async () => {
    const { visible, mode } = (await drawn(page)).options.rightPriceScale;
    return { visible, log: mode === 1 };
  };
  expect(await scale()).toEqual({ visible: true, log: false });
  await set(page, 'chart-price', [['logScale', true]]);
  expect(await scale()).toEqual({ visible: true, log: true });
  await set(page, 'chart-price', [['priceScale', false]]);
  expect(await scale()).toEqual({ visible: false, log: true });

  // ── Data: the readout's time and change, and the time scale ──
  const legend = chart(page).getByTestId('pc-legend');
  const TIME = /\d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2}/;
  await expect(legend).toContainText(TIME);
  await expect(legend.locator('.lt-signed')).toHaveCount(1);
  expect((await drawn(page)).options.timeScale.visible).toBe(true);
  await set(page, 'chart-data', [['showTime', false]]);
  await expect(legend).not.toContainText(TIME);
  await set(page, 'chart-data', [['showChange', false]]);
  await expect(legend.locator('.lt-signed')).toHaveCount(0);
  await set(page, 'chart-data', [['timeScale', false]]);
  expect((await drawn(page)).options.timeScale.visible).toBe(false);

  // ── One reload: every change is kept ──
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
  expect(await marks()).toEqual({ line: false, label: true, name: 'BTC-PERP' });
  await expect.poll(bothDrawn, { timeout: 20_000 }).toBe(2);
  await expect.poll(compared).toEqual({ line: true, label: false, name: 'ETH-PERP' });
  await expect.poll(study).toMatchObject({ line: true, label: true });
  expect(await scale()).toEqual({ visible: false, log: true });
  await expect(legend).not.toContainText(TIME);
  await expect(legend.locator('.lt-signed')).toHaveCount(0);
  expect((await drawn(page)).options.timeScale.visible).toBe(false);
  // The countdown sits on the price scale: hidden with it, and drawn, as kept, once the scale shows again.
  await expect(countdown).toHaveCount(0);
  await set(page, 'chart-price', [['priceScale', true]]);
  await expect(countdown).toBeVisible();

  // ── Each page's Reset turns its settings back: the chart draws as it did before any was turned ──
  for (const tab of ['chart-price', 'chart-data']) {
    await settingsAt(page, tab);
    await page.getByTestId(`perps-settings-${tab}-reset`).click();
    await expect(
      page.getByTestId(tab === 'chart-price' ? 'perps-settings-chart-highLow-off' : 'perps-settings-chart-showTime'),
    ).toBeChecked();
    await closeSettings(page);
  }
  await expect.poll(highLow).toEqual([]);
  expect(await marks()).toEqual({ line: true, label: true, name: '' });
  await expect(countdown).toHaveCount(0);
  await expect.poll(compared).toEqual({ line: false, label: true, name: '' });
  await expect.poll(study).toMatchObject({ line: false, label: false });
  expect(await scale()).toEqual({ visible: true, log: false });
  await expect(legend).toContainText(TIME);
  await expect(legend.locator('.lt-signed')).toHaveCount(1);
  expect((await drawn(page)).options.timeScale.visible).toBe(true);
});
