import { connectDeskWallet, openDesk, openTradeDesk, routeChartMarkets, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const SHARED = new Set(['trade.desk.settings', 'trade.desk.layouts', 'charts.templates']);

function accountStore() {
  const records = new Map();
  return async (page) => {
    await page.route(/\/api\/identity\/trpc\/preferences\.(get|set)(\?|$)/, (route) => {
      const url = new URL(route.request().url());
      const read = url.pathname.endsWith('/preferences.get');
      const body = read ? JSON.parse(url.searchParams.get('input') ?? '{}') : JSON.parse(route.request().postData() ?? '{}');
      const namespace = body.namespace;
      if (!SHARED.has(namespace)) return route.fallback();
      const held = records.get(namespace) ?? { version: 0, value: null };
      if (read)
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ result: { data: { namespace, ...held } } }),
        });
      const next = { version: held.version + 1, value: body.value ?? null };
      records.set(namespace, next);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ result: { data: { namespace, ...next, outcome: 'stored' } } }),
      });
    });
  };
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  const phone = width < 600;
  test(`desk at ${width}x${height}: two charts of one market keep their own indicators, comparisons and drawings, after a reload and in a second browser`, async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const store = accountStore();
    const answers = (p) => async () => {
      await store(p);
      await routeChartMarkets(p, { more: true });
    };
    await openTradeDesk(page, width, height, answers(page));

    const charts = (p) => ({ first: p.getByTestId('perps-chart'), second: p.getByTestId('perps-chart-2') });
    const shown = async (p, which) => {
      if (phone) await showPart(p, 'Chart');
      const chart = charts(p)[which];
      await expect(chart.getByTestId('pc-host').locator('canvas').first()).toBeAttached();
      return chart;
    };
    const showLayout = async (p, name) => {
      const layouts = p.getByTestId('perps-layouts');
      await layouts.getByRole('button', { name, exact: true }).click();
      await expect(layouts.locator('[aria-current="true"]')).toHaveText(name);
    };
    const key = (chart, name) => chart.getByRole('button', { name, exact: true });
    const open = async (chart, name) => {
      if ((await key(chart, name).getAttribute('aria-expanded')) !== 'true') await key(chart, name).click();
    };
    const shut = async (chart, name) => {
      if ((await key(chart, name).getAttribute('aria-expanded')) === 'true') await key(chart, name).click();
    };
    const label = (chart, name) =>
      chart
        .getByTestId('study-price-labels')
        .locator('p')
        .filter({ hasText: new RegExp(`^${name}`) });
    const lines = (chart) => chart.getByTestId('perps-drawing-tools').locator('[data-drawing-id][data-kind="trend"]');
    const compared = (chart) => chart.getByRole('button', { name: /^Remove [A-Z]+-PERP$/ });

    const addStudy = async (chart, name) => {
      await open(chart, 'Indicators');
      await chart.getByRole('button', { name: 'Add indicator', exact: true }).click();
      await chart
        .page()
        .getByRole('button', { name: `Add ${name}`, exact: true })
        .click();
      await chart.page().keyboard.press('Escape');
      await shut(chart, 'Indicators');
    };
    const compare = async (chart, symbol) => {
      await open(chart, 'Comparisons');
      await chart.getByRole('button', { name: 'Add symbol', exact: true }).click();
      await chart.getByRole('textbox', { name: 'Find a market to compare' }).fill(symbol.replace(/-PERP$/, ''));
      await chart.getByRole('button', { name: symbol, exact: true }).click();
      await expect(chart.getByRole('button', { name: `Remove ${symbol}`, exact: true })).toBeVisible();
      await shut(chart, 'Comparisons');
    };
    const drawLine = async (chart) => {
      await open(chart, 'Drawing tools');
      const tools = chart.getByTestId('perps-drawing-tools');
      await tools.getByRole('button', { name: 'Lines', exact: true }).click();
      await tools.getByRole('button', { name: 'Trend line', exact: true }).click();
      const box = await chart.getByTestId('pc-host').boundingBox();
      const p = chart.page();
      await p.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.12);
      await p.mouse.down();
      await p.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.22, { steps: 6 });
      await p.mouse.up();
      await expect(lines(chart)).toHaveCount(1);
      await p.keyboard.press('Escape');
      await p.keyboard.press('Escape');
      await shut(chart, 'Drawing tools');
    };
    const holds = async (p, which, { studies, comparing, drawn }) => {
      const chart = await shown(p, which);
      for (const [name, count] of Object.entries(studies)) await expect(label(chart, name), `${which}: ${name}`).toHaveCount(count);
      await open(chart, 'Comparisons');
      await expect(compared(chart)).toHaveText(comparing);
      await expect(chart.getByRole('button', { name: 'Add symbol', exact: true })).toBeVisible();
      await shut(chart, 'Comparisons');
      await open(chart, 'Drawing tools');
      await expect(lines(chart)).toHaveCount(drawn);
      await expect.poll(() => chart.getByTestId('pc-host').evaluate((el) => el.readDrawnLines?.().length ?? 0)).toBe(drawn);
      await shut(chart, 'Drawing tools');
    };
    const differ = async (p) => {
      await holds(p, 'first', { studies: { 'SMA 20': 1, 'EMA 20': 0 }, comparing: ['ETH-PERP'], drawn: 1 });
      await holds(p, 'second', { studies: { 'SMA 20': 0, 'EMA 20': 1 }, comparing: ['XSTK-PERP'], drawn: 0 });
    };

    await showLayout(page, 'Two charts');
    const second = await shown(page, 'second');
    const field = second.locator('input.chart-symbol');
    await field.click();
    await field.fill('BTC-PERP');
    await second
      .getByTestId('perps-chart-search')
      .getByRole('option', { name: /^BTC-PERP\b/ })
      .click();
    await expect(field).toHaveValue('BTC-PERP');
    await expect((await shown(page, 'first')).locator('input.chart-symbol')).toHaveValue('BTC-PERP');

    const first = await shown(page, 'first');
    await addStudy(first, 'Simple moving average');
    await compare(first, 'ETH-PERP');
    await drawLine(first);
    const two = await shown(page, 'second');
    await addStudy(two, 'Exponential moving average');
    await compare(two, 'XSTK-PERP');
    await differ(page);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/charts-own-${width}.png` });

    await page.reload();
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await expect(page.getByTestId('perps-layouts').locator('[aria-current="true"]')).toHaveText('Two charts');
    await differ(page);

    const other = await browser.newContext({ timezoneId: 'UTC', locale: 'en-US', colorScheme: 'dark', reducedMotion: 'reduce' });
    const elsewhere = await other.newPage();
    await openDesk(elsewhere, width, height, answers(elsewhere));
    await expect(elsewhere.getByTestId('perps-layouts').locator('[aria-current="true"]')).toHaveText('Two charts');
    await differ(elsewhere);
    await other.close();

    await showLayout(page, 'Trade');
    await holds(page, 'first', { studies: { 'SMA 20': 0, 'EMA 20': 0 }, comparing: [], drawn: 0 });
    await showLayout(page, 'Two charts');

    const saving = await shown(page, 'first');
    await open(saving, 'Indicators');
    if (phone) {
      await key(saving, 'Templates, values and panes').click();
      await saving.getByRole('button', { name: 'Templates', exact: true }).click();
      await page.getByRole('button', { name: 'Save as template', exact: true }).click();
      await page.getByLabel('Template name').fill('TEST SMA');
      await page.getByRole('button', { name: 'Save template', exact: true }).click();
      await expect(saving.getByTestId('cw-template-saved')).toBeAttached();
    } else {
      await saving.getByRole('button', { name: 'Save these as a set', exact: true }).click();
      await saving.getByRole('textbox', { name: 'Name this set' }).fill('TEST SMA');
      await page.keyboard.press('Enter');
      await expect(saving.getByTestId('indicator-set-said')).toContainText('“TEST SMA” saved.');
    }
    await shut(saving, 'Indicators');
    const applying = await shown(page, 'second');
    await open(applying, 'Indicators');
    if (phone) {
      await key(applying, 'Templates, values and panes').click();
      await applying.getByRole('button', { name: 'Templates', exact: true }).click();
      await page.getByRole('menuitem', { name: /^TEST SMA/ }).click();
      await expect(applying.getByTestId('perps-template')).toContainText('Template “TEST SMA” applied');
      await expect(applying.getByTestId('perps-template')).toContainText('Drawings placed: 1.');
    } else {
      await applying.getByRole('button', { name: /^TEST SMA/ }).click();
      await expect(applying.getByTestId('indicator-set-said')).toContainText('“TEST SMA” is on this chart. Your drawings are untouched.');
    }
    await shut(applying, 'Indicators');
    await holds(page, 'second', { studies: { 'SMA 20': 1, 'EMA 20': 0 }, comparing: ['XSTK-PERP'], drawn: phone ? 1 : 0 });
    await holds(page, 'first', { studies: { 'SMA 20': 1, 'EMA 20': 0 }, comparing: ['ETH-PERP'], drawn: 1 });
  });
}
