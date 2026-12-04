import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The Trade layout at 1710x985 and 1440x900 computers: a limit order filled in, the ticket at its top. Its foot, Clear and
// Review long, sits inside the panel's visible body with nothing drawn under it, the fields scrolling above (issue 12329).
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
])
  test(`desk at ${width}x${height}: the order ticket shows Clear and Review long at its visible foot with nothing scrolled`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const ticket = page.getByTestId('perps-ticket');
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('59000');
    await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
    const clear = ticket.getByTestId('perps-ticket-clear');
    const review = ticket.getByRole('button', { name: 'Review long' });
    await expect(clear).toBeAttached();
    await expect(review).toBeAttached();
    // The ticket at its top: the order panel scrolled to the ticket's first line, its fields unscrolled. A live trading
    // session puts the ticket first in the column; the demo world's trader has none, so the offer to start one sits above.
    await ticket.evaluate((panel) => {
      const body = panel.querySelector('.pd-panel-body');
      for (const box of panel.querySelectorAll('.pdt-fields')) box.scrollTop = 0;
      body.scrollTop += panel.querySelector('[data-testid="venue-ticket"]').getBoundingClientRect().top - body.getBoundingClientRect().top;
      return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    });

    const fit = await ticket.evaluate((panel) => {
      const body = panel.querySelector('.pd-panel-body').getBoundingClientRect();
      const keys = [
        panel.querySelector('[data-testid="perps-ticket-clear"]'),
        [...panel.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Review long'),
      ];
      return {
        body: { top: body.top, bottom: body.bottom },
        window: innerHeight,
        keys: keys.map((key) => {
          const r = key.getBoundingClientRect();
          // What is drawn at the key's centre is the key itself: no field or note lies under or over it.
          const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
          return { name: key.textContent.trim(), top: r.top, bottom: r.bottom, own: !!hit && key.contains(hit) };
        }),
      };
    });
    for (const key of fit.keys) {
      expect(key.top, `${key.name} starts inside the order panel: ${JSON.stringify(fit)}`).toBeGreaterThanOrEqual(fit.body.top - 0.5);
      expect(key.bottom, `${key.name} ends inside the order panel's visible body: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(
        Math.min(fit.body.bottom, fit.window) + 0.5,
      );
      expect(key.own, `${key.name} is the one thing drawn at its centre: ${JSON.stringify(fit)}`).toBe(true);
    }
  });
