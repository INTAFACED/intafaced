import { publishLiveFigures, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// A table the person arranges, kept: in the Markets list at a 1440x900 computer, its settings key (in the panel's head) hides Funding and moves
// Volume earlier, a header press sorts by Mark and a Shift press then by 24h %, and a filter keeps the markets marked at
// 1,000 or more. After a reload the list opens arranged just so: all four kept, in the layout.
test('desk at 1440x900: the Markets list keeps a hidden column, a moved one, two sort keys and a filter across a reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishLiveFigures(page);
  await page.goto('/trade/futures');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const markets = page.getByTestId('venue-contract-list');
  const table = markets.getByRole('grid', { name: 'Markets' });
  await expect(table.getByRole('row').filter({ hasText: 'XDEV-PERP' })).toBeVisible();
  const heads = () => table.locator('thead th').evaluateAll((ths) => ths.map((th) => th.dataset.colKey));
  const symbols = () =>
    table.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.textContent.match(/(BTC|ETH|X[A-Z]{3})-PERP/)?.[0]).filter(Boolean));
  const head = (key) => table.locator(`thead th[data-col-key="${key}"]`);

  const watchlist = page.locator('section.pd-panel[data-type="watchlist"]').first();
  await watchlist.locator(':scope > .pd-panel-head').getByRole('button', { name: 'Customise view' }).click();
  const menu = page.getByRole('dialog', { name: 'Arrange Markets' });
  await menu.getByRole('checkbox', { name: 'Funding' }).click();
  await menu.getByRole('button', { name: 'Move Volume earlier' }).click();
  await menu.getByLabel('Mark from').fill('1000');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await head('price').locator('.lt-sort').click();
  await head('dayChangePct')
    .locator('.lt-sort')
    .click({ modifiers: ['Shift'] });

  const arranged = async () => {
    const shown = await heads();
    expect(shown, 'Funding is hidden').not.toContain('funding');
    expect(shown.indexOf('dayVolume'), `Volume moved before Mark: ${shown}`).toBeLessThan(shown.indexOf('price'));
    await expect(head('price')).toHaveAttribute('aria-sort', 'descending');
    await expect(head('dayChangePct').locator('.lt-sort-rank')).toHaveText('2');
    await expect(markets.locator('.lt-table-count')).toHaveText(/^2 of 11 shown$/);
    expect(await symbols()).toEqual(['BTC-PERP', 'ETH-PERP']);
  };
  await arranged();
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/arranged-1440.png` });

  await page.reload();
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect(table.getByRole('row').filter({ hasText: 'BTC-PERP' })).toBeVisible();
  await expect(arranged).toPass({ timeout: 10_000 });
});
