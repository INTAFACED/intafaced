import { connectDeskWallet, openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });
const shots = process.env.PERPS_FIT_SHOTS;
const study = (kind, inputs, color) => ({ id: kind + '-1', kind, inputs, color, hiddenOn: [] });
const store = (...studies) => ({ chart: { studies: { studies, remembered: { volume: { inputs: {}, color: 'ma-1' } }, legendAlways: false } } });
const SETS = {
  trend: store(study('supertrend', { period: '10', multiplier: '3' }, 'ma-1'), study('atr', { period: '14' }, 'ma-1'), study('adx', { period: '14', smoothing: '14' }, 'ma-1')),
  bands: store(study('keltner', { period: '20', range: '10', multiplier: '2' }, 'ma-2'), study('candle-profile', { rows: '48' }, 'ma-1'), study('stochastic-rsi', { rsi: '14', stoch: '14', k: '3', d: '3' }, 'ma-1'), study('obv', {}, 'ma-1')),
  cloud: store(study('ichimoku', { tenkan: '9', kijun: '26', senkou: '52' }, 'ma-1'), study('parabolic', { step: '0.02', most: '0.2' }, 'ma-2')),
  long: store(study('ema', { period: '200', source: 'close' }, 'ma-1'), study('sma', { period: '200', source: 'close' }, 'ma-2'), study('donchian', { period: '20' }, 'ma-1')),
};
const opened = async (page, [width, height], value) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openDesk(page, width, height, async () => routeDeskSettings(page, 'trade.desk.settings', value));
  const chart = page.getByTestId('perps-chart').first();
  await expect(chart.getByTestId('pc-host').locator('canvas').first()).toBeAttached({ timeout: 60_000 });
  await page.waitForTimeout(2_500);
  return { chart, errors, plot: chart.getByTestId('pc-host') };
};

test.describe.configure({ mode: 'parallel' });
for (const size of [[1440, 900], [2560, 1440]])
  for (const [name, value] of Object.entries(SETS))
    test('lane46 look: ' + name + ' at ' + size[0], async ({ page }) => {
      test.setTimeout(120_000);
      const { chart, errors } = await opened(page, size, value);
      const said = await chart.getByTestId('study-price-labels').locator('p').allInnerTexts();
      const panes = await chart.locator('.st-pane-label, .st-pane-label-name').allInnerTexts();
      console.log('LANE46 ' + JSON.stringify({ name, size, said, panes, errors }));
      if (shots) await page.screenshot({ path: shots + '/46-' + name + '-' + size[0] + '.png' });
      expect(errors).toEqual([]);
    });

for (const size of [[1440, 900], [2560, 1440]])
  test('lane46 look: anchored vwap at ' + size[0], async ({ page }) => {
    test.setTimeout(150_000);
    const { chart, errors, plot } = await opened(page, size, null);
    const box = await plot.boundingBox();
    const drawn = () => plot.evaluate((el) => el.readDrawnLines().map((one) => ({ dot: one.handles[0], texts: one.texts.map((t) => [t.text, Math.round(t.x), Math.round(t.y)]) })));
    await chart.getByTestId('perps-chart-drawings').click();
    const tools = chart.getByTestId('perps-drawing-tools');
    await tools.getByRole('button', { name: 'Lines', exact: true }).click();
    await tools.getByRole('button', { name: 'Anchored VWAP', exact: true }).click();
    const hint = await chart.getByTestId('perps-drawing-bar').innerText();
    if (shots) await page.screenshot({ path: shots + '/46-anchor-placing-' + size[0] + '.png' });
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await expect(tools.locator('[data-drawing-id][data-kind="anchoredVwap"]')).toHaveCount(1);
    await expect.poll(async () => (await drawn())[0]?.dot?.x ?? null).not.toBeNull();
    const [first] = await drawn();
    await page.mouse.move(box.x + first.dot.x, box.y + first.dot.y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await drawn())[0].dot.x).toBeGreaterThan(first.dot.x + 40);
    const [moved] = await drawn();
    const figure = await tools.locator('[data-drawing-id]').first().innerText();
    if (shots) await page.screenshot({ path: shots + '/46-anchor-menu-' + size[0] + '.png' });
    await chart.getByTestId('perps-chart-drawings').click();
    const bar = chart.getByTestId('perps-drawing-bar');
    await expect(bar).toContainText('Anchored VWAP');
    await bar.getByRole('button', { name: 'Start one candle earlier' }).click();
    await expect.poll(async () => (await drawn())[0].dot.x).toBeLessThan(moved.dot.x);
    const [stepped] = await drawn();
    if (shots) await page.screenshot({ path: shots + '/46-anchor-' + size[0] + '.png' });
    await page.waitForTimeout(1_500);
    await page.reload();
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await expect(plot.locator('canvas').first()).toBeAttached({ timeout: 60_000 });
    await expect.poll(async () => (await drawn())[0]?.texts[0]?.[1] ?? null).toBe(stepped.texts[0][1]);
    const back = await drawn();
    await page.keyboard.press('Escape');
    console.log('LANE46 ' + JSON.stringify({ name: 'anchor', size, hint, figure, first, moved, stepped, back, errors }));
    if (shots) await page.screenshot({ path: shots + '/46-anchor-reloaded-' + size[0] + '.png' });
    expect(errors).toEqual([]);
  });
