import { routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// On a 390x844 phone, opening Drawing tools and picking Horizontal line leaves the price plot open for drawing:
// the drawing palette does not cover the plot, a real pointer click in the middle of the plot places the line, and
// Undo turns enabled.
test('desk at 390x844: the drawing palette leaves the price plot uncovered so tapping its middle places a line and enables Undo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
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

  // Bring the price plot into view so a real tap lands where a person taps it while the palette stays open.
  await plot.scrollIntoViewIfNeeded();
  const sample = await chart.evaluate((panel) => {
    const host = panel.querySelector('[data-testid="pc-host"]');
    const palette = panel.querySelector('[data-testid="perps-fly-drawings"]');
    const r = host.getBoundingClientRect();
    const p = palette.getBoundingClientRect();
    let intercepted = 0;
    const total = 20;
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 5; col++) {
        const x = r.left + r.width * (0.12 + col * 0.17);
        const y = r.top + r.height * (0.15 + row * 0.22);
        const hit = document.elementFromPoint(x, y);
        if (hit && palette.contains(hit)) intercepted += 1;
      }
    }
    const midX = r.left + r.width * 0.5;
    const midY = r.top + r.height * 0.5;
    const midHit = document.elementFromPoint(midX, midY);
    return {
      intercepted,
      total,
      midX,
      midY,
      midInPlot: !!midHit && host.contains(midHit),
      midInPalette: !!midHit && palette.contains(midHit),
      plot: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
      palette: { left: p.left, top: p.top, right: p.right, bottom: p.bottom, width: p.width, height: p.height },
    };
  });
  expect(sample.intercepted, `palette intercepted plot points: ${JSON.stringify(sample)}`).toBe(0);
  expect(sample.midInPalette, `palette covers the middle of the plot: ${JSON.stringify(sample)}`).toBe(false);
  expect(sample.midInPlot, `plot middle is hittable: ${JSON.stringify(sample)}`).toBe(true);

  await page.mouse.click(sample.midX, sample.midY);
  await expect(fly).toBeVisible();
  await expect(undo).toBeEnabled();
  await expect(fly.getByRole('button', { name: /^Horizontal line \d+$/ })).toBeVisible();
  const drawn = await plot.evaluate((el) => el.readDrawnLines?.().length ?? 0);
  expect(drawn).toBe(1);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/draw-palette-390.png` });
});
