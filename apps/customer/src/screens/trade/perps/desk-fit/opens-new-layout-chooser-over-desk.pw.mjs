import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// S10: + beside the layout tabs opens the new-layout chooser, drawn whole over the desk: Start from scratch and
// each template lie inside the window, the point at each one's centre hits that option (nothing clips it or lies on
// it), and a real pointer click on a template adds and shows its layout. On a 390x844 phone + sits at the bar's end
// edge, so the chooser must still open whole inside the window.
for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: + opens the new-layout chooser over the desk, every option seen and clickable`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const add = page.getByTestId('perps-layout-add');
    await add.click();
    await expect(add).toHaveAttribute('aria-expanded', 'true');
    const chooser = page.getByRole('dialog', { name: 'New layout' });
    await expect(chooser).toBeVisible();
    const options = [
      'perps-preset-scratch',
      'perps-preset-trade',
      'perps-preset-chart-focus',
      'perps-preset-two-charts',
      'perps-preset-scanner',
      'perps-preset-pnl',
      'perps-preset-options',
    ];
    const seen = await page.evaluate((ids) => {
      return ids.map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        return {
          id,
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          right: r.right,
          hits: !!hit && el.contains(hit),
          hit: hit?.outerHTML.slice(0, 120),
        };
      });
    }, options);
    for (const one of seen) {
      expect(one.hits, `${one.id} is the element at its own centre: ${JSON.stringify(one)}`).toBe(true);
      expect(one.top, one.id).toBeGreaterThanOrEqual(0);
      expect(one.bottom, one.id).toBeLessThanOrEqual(height + 0.5);
      expect(one.left, one.id).toBeGreaterThanOrEqual(0);
      expect(one.right, one.id).toBeLessThanOrEqual(width + 0.5);
    }
    await expect(chooser.getByRole('button', { name: /Start from scratch/ })).toBeVisible();
    await page.getByTestId('perps-preset-two-charts').click({ timeout: 5_000 });
    await expect(chooser).toHaveCount(0);
    const layouts = page.getByRole('navigation', { name: 'Layouts' });
    await expect(layouts.getByRole('button', { name: 'Two charts 2', exact: true })).toHaveAttribute('aria-current', 'true');
  });
