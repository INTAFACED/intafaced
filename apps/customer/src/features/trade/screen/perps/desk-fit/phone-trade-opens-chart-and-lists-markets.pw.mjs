import { node, useDemoNode, connectDeskWallet, publishLiveFigures, showPart } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 390x844: a layout saved without a chart opens on its Chart part, and the strip lists markets, BTC and ETH first, without typing', async ({
  page,
}) => {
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

  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  await layouts.getByRole('button', { name: 'P&L', exact: true }).click();
  await expect(layouts.locator('[aria-current="true"]')).toHaveText('P&L');

  const tabs = page.getByTestId('perps-phone-tabs');
  await expect(tabs.getByRole('button', { name: 'Chart', exact: true }), 'the P&L layout shows a Chart part on a phone').toBeVisible();
  await expect(tabs.getByRole('button', { name: 'Order', exact: true })).toBeVisible();
  await expect(page.getByTestId('perps-frame'), 'the phone opens the layout on its Chart part').toHaveAttribute('data-tab', 'chart');
  const plot = page.locator('.pd-phone-part[data-tab="chart"]:not([hidden]) canvas').first();
  await expect(plot).toBeVisible();
  const box = await plot.boundingBox();
  expect(box.height, JSON.stringify(box)).toBeGreaterThan(150);

  const strip = page.getByTestId('perps-phone-strip');
  await expect(strip.getByTestId('perps-strip-mark')).toHaveAttribute('data-value', '3000');
  const picker = strip.getByRole('button', { name: 'Change market, now ETH-PERP' });
  await expect(picker).toBeVisible();
  await picker.click();
  const list = page.getByRole('menu');
  await expect(list).toBeVisible();
  const rows = list.getByRole('menuitemradio');
  await expect(rows.nth(0)).toContainText('BTC-PERP');
  await expect(rows.nth(1)).toContainText('ETH-PERP');
  await expect(rows.nth(1)).toHaveAttribute('aria-checked', 'true');
  expect(await rows.count(), 'every listed perpetual is in the list').toBeGreaterThan(2);
  const first = await rows.nth(0).boundingBox();
  expect(first.y + first.height, 'BTC sits in view').toBeLessThanOrEqual(844);

  await rows.nth(0).click();
  await expect(strip.getByTestId('perps-strip-symbol')).toHaveText('BTC-PERP');
  await expect(strip.getByTestId('perps-strip-mark')).toHaveAttribute('data-value', '59990');

  await showPart(page, 'Order');
  await expect(page.getByTestId('perps-ticket')).toBeVisible();
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/phone-trade-chart-markets-390.png` });

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(layouts.locator('[aria-current="true"]')).toHaveText('P&L');
  await expect(page.locator('section.pd-panel[data-type="pnl"]')).toBeVisible();
  await expect(page.locator('section.pd-panel[data-type="chart"]'), 'the phone-only chart stays out of the saved P&L layout').toHaveCount(
    0,
  );
});
