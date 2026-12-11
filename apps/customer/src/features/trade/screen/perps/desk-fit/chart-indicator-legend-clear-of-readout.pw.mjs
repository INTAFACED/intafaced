import { routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1440x900: on a 600, 750 or 900 wide chart panel the indicators named over the price never draw over the readout (issue 14973)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  await page.goto('/trade/futures');
  await connectDemoWallet(page, { signedIn: true });
  const chart = page.getByTestId('perps-chart');
  for (const name of ['Simple moving average', 'Bollinger Bands']) {
    if (!(await page.locator('[data-action="add-indicator"]').isVisible())) await chart.getByTestId('perps-chart-studies').click();
    await page.locator('[data-action="add-indicator"]').click();
    await page.getByRole('button', { name: `Add ${name}`, exact: true }).click();
  }
  await page.keyboard.press('Escape');
  await expect(chart.getByTestId('study-price-labels').locator('p')).toHaveCount(2);
  await expect(chart.getByTestId('pc-legend').locator('.lt-signed')).toHaveText(/^Chg /);

  for (const width of [600, 750, 900]) {
    await chart.evaluate((panel, w) => {
      panel.style.inlineSize = `${w}px`;
    }, width);
    if (process.env.PERPS_FIT_SHOTS) await chart.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/legend-readout-${width}.png` });
    const m = await chart.evaluate((root) => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      const shown = (el) => {
        const r = el.getBoundingClientRect();
        let { left, right, top, bottom } = r;
        for (let up = el.parentElement; up && up !== root; up = up.parentElement) {
          if (getComputedStyle(up).overflow === 'visible') continue;
          const c = up.getBoundingClientRect();
          [left, right, top, bottom] = [Math.max(left, c.left), Math.min(right, c.right), Math.max(top, c.top), Math.min(bottom, c.bottom)];
        }
        return right - left > 0.5 && bottom - top > 0.5 ? { top, bottom, left, right } : null;
      };
      const readout = [...root.querySelectorAll('[data-testid="pc-legend"] > *')].map(shown).filter(Boolean);
      const legend = [...root.querySelectorAll('[data-testid="study-price-labels"] .st-pane-label > *')].map(shown).filter(Boolean);
      return { change: box(root.querySelector('[data-testid="pc-legend"] .lt-signed')), readout, legend };
    });
    const at = `at ${width}px: ${JSON.stringify(m)}`;
    expect(m.legend.length, `the indicators are named ${at}`).toBeGreaterThan(0);
    const over = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    for (const r of m.readout)
      for (const l of m.legend) expect(over(r, l), `an indicator's name or value draws over the readout ${at}`).toBe(false);
    for (const l of m.legend) expect(over(m.change, l), `an indicator draws over Chg ${at}`).toBe(false);
  }
});
