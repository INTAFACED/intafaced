import { publishLiveFigures, routeDeskSettings, node, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// A person's own watchlist (issue 12733), at a computer and on a phone: a market removed and one moved up stay so after
// the page is loaded again, on the same list, and the row's keys are seen whole where a pointer presses them.
for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: a watchlist keeps its removal, its order and its place on the desk after a reload`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await publishLiveFigures(page);
    const symbols = ['ETH-PERP', 'XSTK-PERP', 'BTC-PERP'];
    await routeDeskSettings(page, 'trade.watchlists', [
      { id: 'majors', name: 'Majors', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols }] },
    ]);
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    if (width < 1024) await showPart(page, 'Markets');

    const panel = page.getByTestId('perps-markets');
    const rows = panel.locator('tbody tr[data-symbol]');
    const order = () => rows.evaluateAll((all) => all.map((row) => row.getAttribute('data-symbol')));
    await panel.getByTestId('perps-watchlist-switch').click();
    await page.getByRole('menuitemradio', { name: 'Majors' }).click();
    await expect.poll(order).toEqual(symbols);

    const keys = rows.nth(1).locator('.pdm-row-keys');
    const remove = keys.getByRole('button', { name: 'Remove XSTK-PERP from Majors' });
    // On a phone the page scrolls: the row in the middle of the window, as a person scrolls to it, so its whole card is
    // on screen before the pointer.
    if (width < 1024) await rows.nth(1).evaluate((row) => row.scrollIntoView({ block: 'center' }));
    await rows
      .nth(1)
      .getByRole('button', { name: /^XSTK-PERP · / })
      .hover();
    // Nothing scrolled sideways to reach them.
    expect(await panel.getByRole('region', { name: 'Markets' }).evaluate((region) => region.scrollLeft)).toBe(0);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/own-list-${width}.png` });
    for (const key of await keys.getByRole('button').all()) await expect(key).toBeInViewport({ ratio: 0.99 });
    await remove.click();
    await expect.poll(order).toEqual(['ETH-PERP', 'BTC-PERP']);
    await panel.getByRole('button', { name: 'Move BTC-PERP up' }).click();
    await expect.poll(order).toEqual(['BTC-PERP', 'ETH-PERP']);

    await page.reload();
    if (width < 1024) await showPart(page, 'Markets');
    await expect(panel.getByTestId('perps-watchlist-switch')).toHaveText('Majors');
    await expect.poll(order).toEqual(['BTC-PERP', 'ETH-PERP']);
  });
