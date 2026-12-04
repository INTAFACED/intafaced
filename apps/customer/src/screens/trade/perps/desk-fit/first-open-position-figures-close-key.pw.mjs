import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The Trade layout at a 1440x900 computer, as the desk opens with a position held: the positions panel, scrolled to its
// top, shows the first position's figures and its Close key inside its visible body, never below its edge (issue 12302).
test('desk at 1440x900: the first open position, its figures and its Close key show in the positions panel with nothing scrolled', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const panel = page.getByTestId('perps-blotter');
  const row = panel.getByTestId('venue-positions').getByRole('row').filter({ hasText: 'BTC-PERP' }).first();
  await expect(row).toBeAttached();
  await expect(row.getByTestId('venue-close').getByRole('button', { name: /^Close \d+%$/ })).toBeAttached();
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  });

  const fit = await panel.evaluate((root) => {
    const body = root.querySelector('.pd-panel-body');
    const tr = root.querySelector('[data-testid="venue-positions"] tr[data-symbol="BTC-PERP"]');
    // A figure's box is its drawn text (a range over the cell's contents), not the cell, which may be taller.
    const text = (cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const b = range.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom };
    };
    const key = tr.querySelector('[data-testid="venue-close"] button').getBoundingClientRect();
    const b = body.getBoundingClientRect();
    return {
      scrolled: body.scrollTop,
      bodyTop: b.top,
      bodyBottom: b.bottom,
      market: text(tr.querySelector('td, th')),
      size: text(tr.querySelector('[data-cell="size"]')),
      liquidation: text(tr.querySelector('[data-cell="liquidation"]')),
      closeKey: { top: key.top, bottom: key.bottom },
    };
  });
  // As the desk opens: nothing scrolled.
  expect(fit.scrolled).toBe(0);
  for (const [name, part] of [
    ['market', fit.market],
    ['size', fit.size],
    ['liquidation price', fit.liquidation],
    ['Close key', fit.closeKey],
  ]) {
    expect(part.top, `${name} starts inside the panel: ${JSON.stringify(fit)}`).toBeGreaterThanOrEqual(fit.bodyTop - 0.5);
    expect(part.bottom, `${name} ends inside the panel: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(fit.bodyBottom + 0.5);
  }
});
