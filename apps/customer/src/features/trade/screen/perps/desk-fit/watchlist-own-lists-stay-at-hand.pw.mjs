import { expect, test } from '@playwright/test';
import { boxOf, openDesk, publishLiveFigures, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
const SYMBOLS = ['ETH-PERP', 'XSTK-PERP', 'BTC-PERP', 'BTC-USDC'];
const listOf = (id, name, symbols) => ({
  id,
  name,
  flag: null,
  sections: [{ id: 'main', title: 'Main', collapsed: false, symbols }],
});

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  test(`desk at ${width}x${height}: a person's own markets are walked, moved and found by keyboard and mouse, with the list in view`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const shoot = (name) =>
      process.env.PERPS_FIT_SHOTS
        ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/watchlist-${name}-${width}.png`, timeout: 90_000 })
        : null;
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeDeskSettings(page, 'trade.watchlists', [
        listOf('majors', 'Majors', SYMBOLS),
        listOf('stocks', 'Stocks to watch', ['XSTK-PERP', 'XSTD-PERP']),
      ]);
    });
    const panel = page.getByTestId('perps-markets');
    const rows = panel.locator('tbody tr[data-symbol]');
    const order = () => rows.evaluateAll((all) => all.map((row) => row.dataset.symbol));
    const chart = page.getByTestId('perps-chart').locator('input.chart-symbol, .pd-panel-search input').first();
    const row = (symbol) => panel.locator(`tr[data-symbol="${symbol}"]`);

    const key = panel.getByTestId('perps-watchlist-switch');
    await key.click();
    const menu = page.getByTestId('perps-watchlist-menu');
    await expect(menu.getByRole('menuitemradio', { name: 'Perpetuals' })).toBeFocused();
    const [menuBox, listBox] = [await boxOf(menu), await boxOf(panel.getByTestId('venue-contract-list'))];
    expect(menuBox.left).toBeGreaterThanOrEqual(0);
    expect(menuBox.bottom).toBeLessThanOrEqual(height);
    if (listBox.width < 320) expect([menuBox.left, menuBox.right]).toEqual([listBox.left, listBox.right]);
    for (const item of await menu.locator('[role^="menuitem"]').all()) {
      const seen = await item.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && el.scrollWidth <= el.clientWidth;
      });
      expect(seen, `${await item.textContent()} is whole and on top`).toBe(true);
    }
    await shoot('menu');
    await menu.getByRole('menuitemradio', { name: 'Majors' }).click();
    await expect.poll(order).toEqual(SYMBOLS);
    await expect(key).toBeFocused();
    console.log('WL', width, JSON.stringify(await panel.evaluate((el) => { const out = []; for (let at = el.querySelector('tbody tr'); at && at !== el.parentElement; at = at.parentElement) { const b = at.getBoundingClientRect(); const c = getComputedStyle(at); out.push([at.tagName, at.className, Math.round(b.top), Math.round(b.bottom), at.scrollHeight, c.flex, c.minHeight, c.height, c.overflowY, c.display]); } return [out, [...el.querySelector('.pdm').children].map((k) => [k.className, k.getBoundingClientRect().top, k.getBoundingClientRect().height])]; })));
    await shoot('picked');
    await page.waitForTimeout(1500);
    console.log('WL2', width, JSON.stringify([await boxOf(rows.last()), await boxOf(panel.getByTestId('venue-contract-list'))]));
    const [first, last4, list4] = [
      await boxOf(rows.first()),
      await boxOf(rows.last()),
      await boxOf(panel.getByTestId('venue-contract-list')),
    ];
    expect(last4.bottom, `four markets lie whole in view: ${JSON.stringify({ first, last4, list4 })}`).toBeLessThanOrEqual(
      list4.bottom + 1,
    );
    expect((await boxOf(key)).bottom, 'the list has its name above it').toBeLessThanOrEqual(first.top);
    for (const label of ['Mark', '24h %'])
      await expect(row('BTC-PERP').locator(`td[data-label="${label}"]`)).toBeInViewport({ ratio: 0.95 });

    await row('ETH-PERP')
      .getByRole('button', { name: /^ETH-PERP · / })
      .click();
    await expect(chart).toHaveValue('ETH-PERP');
    await page.keyboard.press('ArrowDown');
    await expect(chart).toHaveValue('XSTK-PERP');
    await page.keyboard.press('ArrowDown');
    await expect(chart).toHaveValue('BTC-PERP');

    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(order).toEqual(['ETH-PERP', 'BTC-PERP', 'XSTK-PERP', 'BTC-USDC']);
    const [from, to] = [await boxOf(row('ETH-PERP')), await boxOf(row('XSTK-PERP'))];
    await page.mouse.move(from.left + 60, from.top + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.left + 60, to.top + to.height - 4, { steps: 6 });
    await expect(row('ETH-PERP')).toHaveAttribute('data-dragged', '');
    await shoot('drag');
    await page.mouse.up();
    await expect.poll(order).toEqual(['BTC-PERP', 'XSTK-PERP', 'ETH-PERP', 'BTC-USDC']);
    await expect(chart).toHaveValue('BTC-PERP');

    await row('BTC-USDC')
      .getByRole('button', { name: /^BTC-USDC · / })
      .focus();
    await page.keyboard.press('Delete');
    await expect.poll(order).toEqual(['BTC-PERP', 'XSTK-PERP', 'ETH-PERP']);
    await expect(panel.getByTestId('perps-watchlist-notice')).toHaveText('BTC-USDC is off Majors.');
    const [strip, last] = [await boxOf(panel.locator('.pdm-notice')), await boxOf(row('ETH-PERP'))];
    expect(strip.top, 'the Undo strip covers no market').toBeGreaterThanOrEqual(last.bottom - 0.5);
    await shoot('removed');
    await panel.getByTestId('perps-watchlist-undo').click();
    await expect.poll(order).toEqual(['BTC-PERP', 'XSTK-PERP', 'ETH-PERP', 'BTC-USDC']);

    await row('BTC-PERP')
      .getByRole('button', { name: /^BTC-PERP · / })
      .focus();
    await page.keyboard.press('/');
    const search = page.getByRole('dialog', { name: 'Search markets' });
    const field = search.getByRole('combobox', { name: 'Search markets' });
    await expect(field).toBeFocused();
    const before = await boxOf(field);
    await shoot('find');
    await page.keyboard.type('etherium');
    await expect(search.getByRole('row', { selected: true })).toHaveAttribute('data-symbol', 'ETH-PERP');
    const fills = await search.evaluate((popup) =>
      [popup, popup.querySelector('[data-lit]')].map((el) => getComputedStyle(el).backgroundColor),
    );
    expect(fills[1], 'the market Enter opens is marked').not.toBe(fills[0]);
    const after = await boxOf(field);
    expect(after.top, 'the field stays put while the results change').toBeCloseTo(before.top, 0);
    expect((await boxOf(search)).bottom, 'the list stays in view under its search').toBeLessThanOrEqual((await boxOf(rows.first())).top);
    await shoot('find-misspelled');
    await page.keyboard.press('Enter');
    await expect(search).toHaveCount(0);
    await expect(chart).toHaveValue('ETH-PERP');

    await page.reload();
    await expect(key).toHaveText('Majors', { timeout: 30_000 });
    await expect.poll(order).toEqual(['BTC-PERP', 'XSTK-PERP', 'ETH-PERP', 'BTC-USDC']);
  });

test("desk at 1440x900: a widget head's search forgives a slip and shows its markets whole, at the top of the desk and at its foot", async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => publishLiveFigures(page));
  const results = page.getByTestId('perps-head-search-results');
  for (const id of ['perps-depth', 'perps-blotter']) {
    const head = page.getByTestId(id).locator('.pd-panel-head').first();
    await head.getByTestId('perps-market-search-open').click();
    await expect(results).toHaveCount(0);
    await page.keyboard.type('bct');
    const first = results.getByRole('option', { selected: true });
    await expect(first).toHaveAttribute('data-symbol', 'BTC-PERP');
    const [box, field] = [await boxOf(results), await boxOf(head.locator('.pd-panel-search input'))];
    expect(box.left >= 0 && box.right <= 1440 && box.top >= 0 && box.bottom <= 900, `${id}: ${JSON.stringify(box)}`).toBe(true);
    expect(box.top >= field.bottom || box.bottom <= field.top, `${id}: the field stays in view`).toBe(true);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/watchlist-head-search-${id}.png` });
    await page.keyboard.press('Enter');
    await expect(results).toHaveCount(0);
  }
  await expect(page.getByTestId('perps-blotter').getByRole('button', { name: 'Showing BTC only. Show every market' })).toBeVisible();
});
