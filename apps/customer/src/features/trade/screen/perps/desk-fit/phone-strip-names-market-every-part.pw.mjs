import { node, useDemoNode, connectDeskWallet, publishLiveFigures, showPart } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 14858: "Trade ETH-PERP" on a 390x844 phone opened the desk on a layout with no chart (P&L) and nothing on screen
// named the market, its mark price or its funding; the Order part showed the ticket with no market above it. Every part
// of every layout now has the perpetual's strip at its top: the market, its mark price and its funding.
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

  // The Trade layout, on its chart.
  await named();

  // The P&L layout, the one the walk landed on: no chart, the account's value first.
  await page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name: 'P&L', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Layouts' }).locator('[aria-current="true"]')).toHaveText('P&L');
  await named();

  // Its Order part keeps the strip above the ticket.
  await showPart(page, 'Order');
  await named();
  const ticket = page.getByTestId('perps-ticket');
  await expect(ticket).toBeVisible();
  const top = await strip.boundingBox();
  const below = await ticket.boundingBox();
  expect(top.y + top.height, JSON.stringify({ top, below })).toBeLessThanOrEqual(below.y + 0.5);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/phone-strip-order-390.png` });
});
