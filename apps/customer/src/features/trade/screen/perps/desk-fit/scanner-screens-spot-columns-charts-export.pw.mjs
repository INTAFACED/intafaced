import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: the Scanner screens spot markets with picked columns, as a table and as charts, and exports the rows`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => publishLiveFigures(page));
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    if (width < 1024) await showPart(page, 'Markets');
    const scanner = page.getByTestId('perps-scanner');
    const scan = scanner.getByTestId('perps-scan');
    await scanner.scrollIntoViewIfNeeded();

    await scan.getByRole('button', { name: 'Add filter', exact: true }).click();
    const form = page.getByRole('form', { name: 'Screen filters' });
    await form.getByRole('combobox', { name: 'Market kind' }).selectOption({ label: 'Spot' });
    await form.getByRole('button', { name: 'Apply', exact: true }).press('Enter');
    await expect(scan).toHaveAttribute('data-kind', 'spot');
    const table = scan.getByRole('grid', { name: 'Screener results' });
    const rows = table.locator('tbody tr[data-symbol]');
    const listed = () => rows.evaluateAll((trs) => trs.map((tr) => tr.getAttribute('data-symbol')));
    await expect.poll(async () => (await listed()).length, 'the spot markets are listed').toBeGreaterThan(0);
    const symbols = await listed();
    for (const symbol of symbols) expect(symbol, 'a spot pair, never a perpetual').not.toMatch(/-PERP$/);
    await expect(scan.getByTestId('screener-count')).toHaveText(
      `${symbols.length} ${symbols.length === 1 ? 'market matches' : 'markets match'}`,
    );

    const press = async (name, key) => {
      if (width < 1024) return key.click();
      await scanner.getByRole('button', { name: 'Panel menu' }).click();
      return page.getByRole('menuitem', { name, exact: true }).click();
    };
    await press('Columns', scan.getByTestId('perps-scan-columns'));
    const columns = page.getByRole('group', { name: 'Columns', exact: true });
    await columns.getByRole('checkbox', { name: 'Volume 24h' }).press('Space');
    await expect(columns.getByRole('checkbox', { name: 'Volume 24h' })).not.toBeChecked();
    await columns.getByRole('checkbox', { name: 'High 24h' }).press('Space');
    await expect(columns.getByRole('checkbox', { name: 'High 24h' })).toBeChecked();
    await page.getByRole('combobox', { name: 'Change timeframe' }).selectOption({ label: '1 hour' });
    await page.keyboard.press('Escape');
    const headers = () => table.locator('thead th').allInnerTexts();
    await expect.poll(headers).toEqual(['Market', 'Last', 'Change 1h', 'High 24h']);
    await expect(rows.first().locator('td[data-column="change"]')).toHaveAttribute('data-state', /^(value|no-history|not-served)$/);

    const panel = (await scanner.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    const inside = async (locator, name) => {
      const at = await locator.boundingBox();
      expect(at, `${name} is drawn`).not.toBeNull();
      expect(at.x, `${name} starts inside the panel`).toBeGreaterThanOrEqual(panel.x - 0.5);
      expect(at.x + at.width, `${name} ends inside the panel`).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
    };
    await inside(scan.getByTestId('perps-scan-columns'), 'Columns');
    await inside(scan.getByRole('group', { name: 'View' }), 'the view keys');
    await inside(scan.getByRole('button', { name: 'Export CSV' }), 'Export CSV');
    await inside(scan.getByTestId('screener-count'), 'the count');
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/scanner-spot-${width}.png` });

    const view = scan.getByRole('group', { name: 'View' });
    await view.getByRole('button', { name: 'Chart' }).click();
    await expect(view.getByRole('button', { name: 'Chart' })).toHaveAttribute('aria-pressed', 'true');
    await expect(table).toHaveCount(0);
    const cards = scan.getByRole('list', { name: 'Screener charts' }).getByRole('listitem');
    await expect(cards).toHaveCount(symbols.length);
    expect(await cards.evaluateAll((items) => items.map((item) => item.getAttribute('data-symbol')))).toEqual(symbols);
    await expect(cards.first().locator('[data-chart]')).toHaveAttribute('data-chart', /^(drawn|no-history)$/);
    await inside(cards.first(), 'a chart card');
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/scanner-charts-${width}.png` });
    await view.getByRole('button', { name: 'Table' }).click();
    await expect.poll(listed).toEqual(symbols);

    const downloading = page.waitForEvent('download');
    await press('Export CSV', scan.getByRole('button', { name: 'Export CSV' }));
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('screen-results.csv');
    const lines = readFileSync(await download.path(), 'utf8')
      .trim()
      .split('\n');
    expect(lines[0]).toBe('symbol,last,change_pct_1h,high_24h');
    expect(lines.slice(1).map((line) => line.split(',')[0])).toEqual(symbols);
  });
}
