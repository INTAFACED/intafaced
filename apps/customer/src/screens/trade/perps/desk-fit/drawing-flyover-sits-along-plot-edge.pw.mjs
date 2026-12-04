import { routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// At 1440x900 in the Trade layout, the drawing flyover stays a slim rail along the plot's end edge so the middle of
// the price plot stays open for drawing while the palette is open.
test('desk at 1440x900: the drawing flyover sits along the plot edge and leaves the middle open for drawing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);

  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();

  await chart.getByTestId('perps-chart-drawings').click();
  const fly = chart.getByTestId('perps-fly-drawings');
  await expect(fly).toBeVisible();

  await fly.getByRole('button', { name: 'Lines', exact: true }).click();
  const horizontal = fly.getByRole('button', { name: 'Horizontal line', exact: true });
  await horizontal.click();
  await expect(horizontal).toHaveAttribute('aria-pressed', 'true');
  const undo = fly.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeDisabled();

  const fit = await chart.evaluate((panel) => {
    const host = panel.querySelector('[data-testid="pc-host"]');
    const palette = panel.querySelector('[data-testid="perps-fly-drawings"]');
    const r = host.getBoundingClientRect();
    const p = palette.getBoundingClientRect();
    const midX = r.left + r.width * 0.5;
    const midY = r.top + r.height * 0.5;
    const midHit = document.elementFromPoint(midX, midY);
    return {
      midX,
      midY,
      midInPlot: !!midHit && host.contains(midHit),
      midInPalette: !!midHit && palette.contains(midHit),
      overflowX: palette.scrollWidth - palette.clientWidth,
      plotWidth: r.width,
      paletteWidth: p.width,
    };
  });
  expect(fit.midInPalette, `desktop palette covers plot middle: ${JSON.stringify(fit)}`).toBe(false);
  expect(fit.midInPlot, `desktop plot middle is hittable: ${JSON.stringify(fit)}`).toBe(true);
  expect(fit.overflowX, `desktop palette overflows horizontally: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(1);

  await page.mouse.click(fit.midX, fit.midY);
  await expect(fly).toBeVisible();
  await expect(undo).toBeEnabled();
  const drawn = await plot.evaluate((el) => el.readDrawnLines?.().length ?? 0);
  expect(drawn).toBe(1);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/draw-palette-1440.png` });
});
