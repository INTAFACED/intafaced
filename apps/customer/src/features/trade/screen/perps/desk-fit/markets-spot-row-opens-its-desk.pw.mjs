import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// intafaced issue 13380: signed in, the venue's PURR/USDC on Markets' Spot tab opened /coin/PURR, which reads only our own
// book, found no PURR there and sent the trader straight back to Markets. Its row and its Buy link each open the market's
// spot desk, where it trades, and the address stays there.
for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  test(`Markets at ${width}x${height}: the venue's spot row and its Buy link each open its spot desk`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'markets_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    const desk = '/trade/spot/PURR-USDC';
    const press = async (link) => {
      await page.goto('/trade');
      await connectDemoWallet(page, { signedIn: true });
      await page.getByRole('group', { name: 'Markets' }).getByRole('button', { name: 'Spot', exact: true }).click();
      const row = page
        .getByRole('grid', { name: 'Markets', exact: true })
        .getByRole('row')
        .filter({ has: page.getByRole('link', { name: /^PURR\/USDC/ }) });
      await expect(row).toHaveCount(1);
      await expect(row).toBeVisible();
      await expect(row.getByRole('link', { name: /^Details for / }), 'no coin page for a venue market').toHaveCount(0);
      const target = await link(row);
      await expect(target).toHaveAttribute('href', desk);
      await target.click();
      await expect(page).toHaveURL(new RegExp(`${desk}$`));
      // The room the address names stays: the coin page's bounce back to Markets came a moment after it opened.
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
      await expect(page).toHaveURL(new RegExp(`${desk}$`));
      await expect(page.getByText('PURR/USDC').first()).toBeVisible();
    };
    await press((row) => row.getByRole('link', { name: /^PURR\/USDC/ }));
    // The table's Action column, drawn where the screen is wide enough for it.
    if (width >= 1024) await press((row) => row.getByRole('button', { name: 'Buy PURR' }));
    // The featured board's Buy link, at every width.
    await press(async () => {
      const board = page.getByRole('region', { name: 'Featured' });
      await board.getByRole('group', { name: 'Show a market' }).getByRole('button', { name: 'PURR', exact: true }).click();
      return board.getByRole('link', { name: 'Buy PURR' });
    });
  });
}
