import { routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The desk's watchlist and indicator panes at the two computer sizes the beta is used at.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: a watchlist is named, a second one added and renamed, and a row's menu puts a market on it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await routeDeskSettings(page, 'trade.watchlists', [
      { id: 'majors', name: 'Majors', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['ETH-PERP'] }] },
    ]);
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    const panel = page.getByTestId('perps-watchlist');
    const title = panel.getByTestId('perps-watchlist-switch');

    await title.click();
    await panel.getByTestId('perps-watchlist-new').click();
    await panel.getByLabel('List name').fill('TEST Alts');
    await panel.getByRole('button', { name: 'Save' }).click();
    await expect(title).toHaveText('TEST Alts');

    await title.click();
    await panel.getByTestId('perps-watchlist-rename').click();
    await expect(panel.getByLabel('List name')).toHaveValue('TEST Alts');
    await panel.getByLabel('List name').fill('TEST Core');
    await panel.getByRole('button', { name: 'Save' }).click();
    await expect(title).toHaveText('TEST Core');
    await title.click();
    await expect(page.getByRole('menuitemradio')).toHaveText(['Perpetuals', 'Majors', 'TEST Core']);
    await page.getByRole('menuitemradio', { name: 'Perpetuals' }).click();

    const row = panel.locator('tbody tr[data-symbol="BTC-PERP"]');
    const more = row.getByRole('button', { name: 'More for BTC-PERP' });
    await row.hover();
    await expect(more).toBeInViewport();
    await more.click();
    await expect(page.getByRole('menuitem')).toHaveText(['Add to Majors', 'Add to TEST Core']);
    await page.getByRole('menuitem', { name: 'Add to TEST Core' }).click();
    await title.click();
    await page.getByRole('menuitemradio', { name: 'TEST Core' }).click();
    await expect
      .poll(() => panel.locator('tbody tr[data-symbol]').evaluateAll((all) => all.map((r) => r.dataset.symbol)))
      .toEqual(['BTC-PERP']);
  });

  test(`desk at ${width}x${height}: an indicator's pane carries its name and its value`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await routeDeskSettings(page);
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    const chart = page.getByTestId('perps-chart');
    await chart.getByTestId('perps-chart-studies').click();
    await page.locator('[data-action="add-indicator"]').click();
    await page.getByRole('button', { name: 'Add Relative Strength Index' }).click();
    await page.keyboard.press('Escape');

    // The only pane: the desk's chart draws its own volume.
    await expect(chart.locator('.st-pane-label .st-pane-label-name')).toHaveText(['RSI 14']);
    const label = chart.locator('.st-pane-label').filter({ hasText: 'RSI 14' });
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/pane-labels-${width}.png` });
    await expect(label.locator('.st-pane-label-value')).toHaveText(/^\d+(\.\d+)?$/);
    // The label sits at the top of the indicator's own pane, under the price pane, inside the chart.
    const at = await label.evaluate((el) => {
      const host = el.closest('.st-pane-labels').parentElement.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { top: r.top - host.top, bottom: r.bottom - host.top, height: host.height };
    });
    expect(at.top, JSON.stringify(at)).toBeGreaterThan(at.height / 3);
    expect(at.bottom, JSON.stringify(at)).toBeLessThanOrEqual(at.height);
  });
}
