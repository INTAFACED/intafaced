import { node, useDemoNode, connectDeskWallet, publishLiveFigures, showPart } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 390x844: each part names the market, its mark price and funding, the Order part above its ticket', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishLiveFigures(page);
  await page.goto('/trade/futures/ETH-PERP');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const strip = page.getByTestId('perps-phone-strip');
  const named = async () => {
    await expect(strip).toBeInViewport();
    await expect(strip.getByTestId('perps-strip-symbol')).toHaveText('ETH-PERP');
    await expect(strip.getByTestId('perps-strip-mark')).toHaveAttribute('data-value', '3000');
    await expect(strip.getByTestId('perps-strip-funding')).toHaveAttribute('data-rate', '-0.0000125');
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(sideways, 'the strip scrolls the page sideways').toBeLessThanOrEqual(0);
  };

  await named();

  await page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name: 'P&L', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Layouts' }).locator('[aria-current="true"]')).toHaveText('P&L');
  await named();

  await showPart(page, 'Order');
  await named();
  const ticket = page.getByTestId('perps-ticket');
  await expect(ticket).toBeVisible();
  const top = await strip.boundingBox();
  const below = await ticket.boundingBox();
  expect(top.y + top.height, JSON.stringify({ top, below })).toBeLessThanOrEqual(below.y + 0.5);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/phone-strip-order-390.png` });
});
