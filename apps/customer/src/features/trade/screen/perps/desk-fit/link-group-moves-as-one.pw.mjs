import { publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { accountStore, connected, openLinkedDesk, settled, shot } from '../testing/link-desk.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const TRADE = '/trade/futures?layout=trade';
const chartOf = (page, testId = 'perps-chart') => page.getByTestId(testId).locator('input.chart-symbol');
const sizeOf = (page, asset) => page.getByTestId('perps-ticket').getByRole('textbox', { name: `Size (${asset})`, exact: true });

const widgets = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.pd-panel[data-testid]')].flatMap((panel) => {
        const chip = panel.querySelector('.color-chip[data-group]');
        return chip ? [[panel.dataset.testid, `${chip.dataset.group} ${chip.getAttribute('aria-label')}`]] : [];
      }),
    ),
  );

const recordFrames = (page) =>
  page.evaluate(() => {
    const seen = [];
    window.linkFrames = seen;
    const read = () => {
      const linked = {};
      const others = {};
      for (const panel of document.querySelectorAll('.pd-panel[data-testid]')) {
        const chip = panel.querySelector('.color-chip[data-group]');
        if (!chip) continue;
        const name = chip.getAttribute('aria-label') ?? '';
        const symbol = name.match(/[A-Z0-9]+-PERP/)?.[0] ?? name;
        (chip.dataset.group === '1' ? linked : others)[panel.dataset.testid] = symbol;
      }
      const chart = document.querySelector('[data-testid="perps-chart"] input.chart-symbol');
      if (chart) linked.chartName = chart.value;
      const ticket = document.querySelector('[data-testid="perps-ticket"]');
      const nameOf = (field) => field.getAttribute('aria-label') ?? field.labels?.[0]?.textContent ?? '';
      const size = [...(ticket?.querySelectorAll('input') ?? [])].map((one) => nameOf(one).match(/^Size \((\w+)\)/)?.[1]).find(Boolean);
      if (size) linked.ticketSize = `${size}-PERP`;
      const row = document.querySelector('[data-testid="venue-positions"] tr[data-selected]');
      if (row) linked.positionRow = row.dataset.symbol;
      const entry = {
        linked: JSON.stringify(linked),
        others: JSON.stringify(others),
        rows: document.querySelectorAll('[data-testid="venue-positions"] tr[data-symbol]').length,
        ticket: Boolean(size),
        plot: Boolean(document.querySelector('[data-testid="perps-chart"] canvas')),
        at: Math.round(performance.now()),
      };
      const last = seen.at(-1);
      if (!last || ['linked', 'others', 'rows', 'ticket', 'plot'].some((key) => last[key] !== entry[key])) seen.push(entry);
      if (window.linkFrames === seen) requestAnimationFrame(read);
    };
    read();
  });
const framesSeen = (page) =>
  page.evaluate(async () => {
    for (let drawn = 0; drawn < 2; drawn += 1) await new Promise(requestAnimationFrame);
    const seen = window.linkFrames;
    window.linkFrames = null;
    return seen;
  });

async function movesAsOne(page, how, to, act) {
  await recordFrames(page);
  await act();
  await expect(chartOf(page)).toHaveValue(to);
  await expect(sizeOf(page, to.split('-')[0])).toBeVisible();
  await expect(page.getByTestId('perps-chart').getByTestId('pc-host').locator('canvas').first()).toBeAttached();
  await settled(page);
  const frames = await framesSeen(page);
  for (const frame of frames)
    expect(
      new Set(Object.values(JSON.parse(frame.linked))).size,
      `${how}: every linked widget on one market, in every frame: ${frame.linked}`,
    ).toBe(1);
  expect(new Set(frames.map((frame) => frame.others)).size, `${how}: widgets outside the group never move`).toBe(1);
  expect(
    frames.every((frame) => frame.rows > 0 && frame.ticket),
    `${how}: the positions and the order ticket never go blank: ${JSON.stringify(frames)}`,
  ).toBe(true);
  expect(Object.values(JSON.parse(frames.at(-1).linked))[0]).toBe(to);
  return frames;
}

const positionRow = (page, symbol) =>
  page.getByTestId('venue-positions').locator(`tbody tr[data-symbol="${symbol}"]`).locator('[data-cell="mark"]').first();
const paintOf = (page, type, rows) =>
  page
    .locator(`[data-type="${type}"] tbody tr${rows}`)
    .first()
    .evaluate((row) => {
      const colourOf = (one) => getComputedStyle(one).backgroundColor;
      return [...new Set([...row.cells].map((cell) => (colourOf(cell) === 'rgba(0, 0, 0, 0)' ? colourOf(row) : colourOf(cell))))];
    });
const groupColour = (page, type, token) =>
  page
    .locator(`[data-type="${type}"] tbody tr[data-selected]`)
    .first()
    .evaluate((row, name) => getComputedStyle(row).getPropertyValue(name).trim(), token);
const listRow = (page, type, symbol) => page.locator(`[data-type="${type}"] tbody tr[data-symbol="${symbol}"]`).first();

for (const [width, height] of [
  [1440, 900],
  [5120, 1440],
])
  test(`desk at ${width}x${height}: a press on a position, an order, a watchlist or scanner row, or a typed market, moves the whole link group in one frame and nothing else, and an order typed for one market is not carried to another`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openLinkedDesk(page, width, height, () => (width > 3000 ? publishLiveFigures(page) : undefined));
    await expect(chartOf(page)).toHaveValue('BTC-PERP');
    await expect(positionRow(page, 'ETH-PERP')).toBeVisible();

    await sizeOf(page, 'BTC').fill('0.25');
    const frames = await movesAsOne(page, 'position row', 'ETH-PERP', () => positionRow(page, 'ETH-PERP').click());
    test.info().annotations.push({ type: 'frames', description: JSON.stringify(frames.map(({ at, plot, rows }) => ({ at, plot, rows }))) });
    await expect(sizeOf(page, 'ETH'), 'the size typed for BTC is gone').toHaveValue('');
    await page.mouse.move(0, 0);
    const marked = await paintOf(page, 'positions', '[data-selected]');
    expect(marked, 'the group’s position is painted as one block').toHaveLength(1);
    expect(marked, 'and stands out from the others').not.toEqual(await paintOf(page, 'positions', '[data-symbol]:not([data-selected])'));
    const colour = await groupColour(page, 'positions', '--pd-pick');
    expect(colour, 'in the group’s own colour').not.toBe('');
    expect(colour, 'the same as in the watchlist').toBe(await groupColour(page, 'watchlist', '--pdm-pick'));
    await shot(page, `link-moves-${width}-eth`);

    await movesAsOne(page, 'watchlist row', 'BTC-PERP', () => listRow(page, 'watchlist', 'BTC-PERP').locator('td').first().click());

    await page.getByTestId('perps-blotter').getByRole('button', { name: 'Open orders', exact: true }).click();
    const order = page
      .getByTestId('venue-open-orders')
      .locator('tbody tr[data-row]')
      .filter({ has: page.getByRole('link', { name: 'ETH-PERP', exact: true }) })
      .first();
    const to = 'ETH-PERP';
    await order.locator('[data-cell="price"]').click();
    await expect(chartOf(page)).toHaveValue(to);
    await expect(sizeOf(page, 'ETH')).toBeVisible();
    await page.getByTestId('perps-blotter').getByRole('button', { name: 'Positions', exact: true }).click();

    await movesAsOne(page, 'typed in the ticket', 'BTC-PERP', async () => {
      const field = page.getByTestId('perps-ticket').locator('.pd-panel-head input').first();
      await page.getByTestId('perps-ticket').getByTestId('perps-market-search-open').click();
      await field.fill('btc');
      await field.press('Enter');
    });
    if (width > 3000) {
      const row = page.locator('[data-type="scanner"] tbody tr[data-symbol]:not([data-symbol="BTC-PERP"])').first();
      await expect(row).toBeVisible();
      const symbol = await row.getAttribute('data-symbol');
      await movesAsOne(page, 'scanner row', symbol, () => row.locator('td').first().click());
      const held = page.locator('.pd-pick-row').getByRole('button', { name: 'Show BTC-PERP in its link group' }).first();
      await movesAsOne(page, 'exposure row', 'BTC-PERP', () => held.press('Enter'));
    }
  });

test('desk at 1440x900: a chart that leaves its group keeps the market, and one that joins takes the group’s', async ({ page }) => {
  test.setTimeout(240_000);
  await openLinkedDesk(page, 1440, 900, undefined, TRADE);
  const layouts = page.getByTestId('perps-layouts');
  await layouts.getByRole('button', { name: 'Two charts', exact: true }).click();
  await expect(layouts.locator('[aria-current="true"]')).toHaveText('Two charts');
  const link = async (item) => {
    await page.getByTestId('perps-chart-2').locator('.pd-link-key').click();
    await page.getByTestId(`perps-chart-2-${item}-square`).click();
  };
  await expect(chartOf(page, 'perps-chart-2')).toHaveValue('ETH-PERP');
  await link('link-green');
  await expect(chartOf(page, 'perps-chart-2')).toHaveValue('BTC-PERP');
  await link('unlink');
  await expect(chartOf(page, 'perps-chart-2')).toHaveValue('BTC-PERP');
  await positionRow(page, 'ETH-PERP').click();
  await expect(chartOf(page)).toHaveValue('ETH-PERP');
  await expect(chartOf(page, 'perps-chart-2')).toHaveValue('BTC-PERP');
  await link('link-green');
  await expect(chartOf(page, 'perps-chart-2')).toHaveValue('ETH-PERP');
});

test('desk at 5120x1440: every widget keeps its own market and colour after a reorder, a layout switch, a reload, a second window and a second browser', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const store = accountStore();
  const answers = (on) => async () => {
    await store.route(on);
    await publishLiveFigures(on);
  };
  await openLinkedDesk(page, 5120, 1440, answers(page));
  const layouts = page.getByTestId('perps-layouts');
  const home = await layouts.locator('[aria-current="true"]').textContent();
  const charts = Object.keys(await widgets(page)).filter((one) => /^perps-chart-\d+$/.test(one));
  expect(charts.length).toBeGreaterThan(3);
  const [blue, alone] = charts;
  await page.getByTestId(blue).locator('.pd-link-key').click();
  await page.getByTestId(`${blue}-link-blue-square`).click();
  await positionRow(page, 'ETH-PERP').click();
  await expect(chartOf(page)).toHaveValue('ETH-PERP');
  const set = await widgets(page);
  expect(set[blue]).toMatch(/^2 /);
  expect(set[alone]).toMatch(/^none /);
  expect(set['perps-ticket']).toMatch(/^1 .*ETH-PERP/);
  const kept = async (on, when) => expect.poll(() => widgets(on), { message: when }).toEqual(set);

  await page.getByTestId(blue).getByRole('button', { name: 'Panel menu' }).click();
  await page.locator(`[data-testid^="${blue}-move-"]`).first().click();
  await kept(page, 'after a reorder');

  await layouts.getByRole('button', { name: 'Two charts', exact: true }).click();
  await expect(layouts.locator('[aria-current="true"]')).toHaveText('Two charts');
  await layouts.getByRole('button', { name: home.trim(), exact: true }).click();
  await kept(page, 'after a layout switch');

  await expect.poll(() => store.saved().includes(`"${blue.replace('perps-', '')}":"blue"`)).toBe(true);
  await expect.poll(() => store.opens(), 'the account knows which layout is open').toBe(home.trim());
  await page.reload();
  await connected(page);
  await kept(page, 'after a reload');

  const other = await browser.newContext({ timezoneId: 'UTC', locale: 'en-US', colorScheme: 'dark', reducedMotion: 'reduce' });
  const elsewhere = await other.newPage();
  await openLinkedDesk(elsewhere, 5120, 1440, answers(elsewhere));
  await kept(elsewhere, 'in a second browser');
  await shot(elsewhere, 'link-kept-5120-second-browser');

  const second = await other.newPage();
  await openLinkedDesk(second, 5120, 1440, answers(second));
  await kept(second, 'in a second window');
  await positionRow(second, 'BTC-PERP').click();
  await expect(chartOf(second)).toHaveValue('BTC-PERP');
  await kept(elsewhere, 'the first window, after the second one moved its own group');
  await other.close();
});

test('desk at 1440x900: linked charts share drawings when asked, and not before', async ({ page }) => {
  test.setTimeout(240_000);
  const store = accountStore();
  await openLinkedDesk(page, 1440, 900, () => store.route(page), TRADE);
  const layouts = page.getByTestId('perps-layouts');
  await layouts.getByRole('button', { name: 'Two charts', exact: true }).click();
  await expect(layouts.locator('[aria-current="true"]')).toHaveText('Two charts');
  const one = page.getByTestId('perps-chart');
  const two = page.getByTestId('perps-chart-2');
  await two.locator('.pd-link-key').click();
  await page.getByTestId('perps-chart-2-link-green-square').click();
  await expect(chartOf(page, 'perps-chart-2')).toHaveValue('BTC-PERP');
  const drawn = (chart) => chart.getByTestId('pc-host').evaluate((el) => el.readDrawnLines?.().length ?? 0);
  const draw = async (chart, from) => {
    const key = chart.getByRole('button', { name: 'Drawing tools', exact: true });
    if ((await key.getAttribute('aria-expanded')) !== 'true') await key.click();
    const tools = chart.getByTestId('perps-drawing-tools');
    await tools.getByRole('button', { name: 'Lines', exact: true }).click();
    await tools.getByRole('button', { name: 'Trend line', exact: true }).click();
    const box = await chart.getByTestId('pc-host').boundingBox();
    await page.mouse.move(box.x + box.width * from, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * (from + 0.15), box.y + box.height * 0.3, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    if ((await key.getAttribute('aria-expanded')) === 'true') await key.click();
  };
  const share = async (chart, testId, on) => {
    await chart.getByRole('button', { name: 'Panel menu' }).click();
    const item = page.getByTestId(`${testId}-sync-drawings`);
    await expect(item).toHaveAttribute('aria-checked', String(!on));
    await item.click();
    await expect(item).toHaveAttribute('aria-checked', String(on));
    await page.keyboard.press('Escape');
  };

  await draw(one, 0.4);
  await expect.poll(() => drawn(one)).toBe(1);
  expect(await drawn(two), 'sharing is off until asked').toBe(0);
  await share(one, 'perps-chart', true);
  await expect.poll(() => drawn(two)).toBe(1);
  await draw(two, 0.1);
  await expect.poll(() => drawn(two)).toBe(2);
  await expect.poll(() => drawn(one)).toBe(2);
  await shot(page, 'link-drawings-shared');

  await page.reload();
  await connected(page);
  await expect.poll(() => drawn(one)).toBe(2);
  await expect.poll(() => drawn(two)).toBe(2);
  await share(two, 'perps-chart-2', false);
  await draw(one, 0.2);
  await expect.poll(() => drawn(one)).toBe(3);
  expect(await drawn(two), 'each chart keeps its own again').toBe(2);
});
