import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  test(`Markets at ${width}x${height}: the venue's USDC spot row and its Buy link each open the coin's page, whose Pro Desk key opens its spot desk`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'markets_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    const coin = '/coin/PURR?quote=USDC';
    const desk = '/trade/spot/PURR-USDC';
    const press = async (link, key) => {
      await page.goto('/trade');
      await connectDemoWallet(page, { signedIn: true });
      await page.getByRole('group', { name: 'Markets' }).getByRole('button', { name: 'Spot', exact: true }).click();
      const row = page
        .getByRole('grid', { name: 'Markets', exact: true })
        .getByRole('row')
        .filter({ has: page.getByRole('link', { name: /^PURR\/USDC/ }) });
      await expect(row).toHaveCount(1);
      await expect(row).toBeVisible();
      await expect(row.getByRole('link', { name: /^Details for / }), 'the row itself is the way to the coin page').toHaveCount(0);
      const target = await link(row);
      await expect(target).toHaveAttribute('href', coin);
      if (key) await target.press(key);
      else await target.click();
      await expect(page).toHaveURL((url) => url.pathname + url.search === coin);
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
      await expect(page).toHaveURL((url) => url.pathname + url.search === coin);
      await expect(page.getByTestId('buy-button'), "the coin page's own Buy and Sell").toHaveText('Buy or sell');
      const proDesk = page.getByTestId('trade-button');
      await expect(proDesk).toHaveText('Pro Desk');
      await expect(proDesk).toHaveAttribute('href', desk);
    };
    await press((row) => row.getByRole('link', { name: /^PURR\/USDC/ }));
    if (width >= 1024) {
      const buy = (row) => row.getByRole('link', { name: 'Buy PURR', exact: true });
      await press(buy);
      await press(buy, 'Enter');
    }
    await press(async (row) => {
      if (width >= 1024) {
        await expect(page.getByRole('region', { name: 'Featured' }), 'the desktop compares in the table and its side pane').toHaveCount(0);
        await row.getByRole('link', { name: /^PURR\/USDC/ }).focus();
        return page.getByRole('link', { name: 'Open PURR', exact: true });
      }
      const board = page.getByRole('region', { name: 'Featured' });
      await expect(board).toBeVisible();
      await board.getByRole('group', { name: 'Show a market' }).getByRole('button', { name: 'PURR', exact: true }).click();
      return board.getByRole('link', { name: 'Buy PURR' });
    });
  });
}
