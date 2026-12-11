import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The ladder and the account's Today, as the redesign's pictures (S18, S21) draw them: the ladder's Hide P&L
// key after its position and order lines masks its figures and shows them again; its minus is off at the smallest size;
// its Flatten sits whole at the foot beside the zoom keys. The account's Today % needs the venue's account history, which
// the demo world does not publish: desk-markets.render.test.tsx checks it.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the ladder hides its P&L, its minus is off at the smallest size, Flatten shows`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await page.getByTestId('perps-panel-add').click();
    await page.getByTestId('perps-gallery-depth').click();
    await page.keyboard.press('Escape');
    const panel = page.getByTestId('perps-depth');
    await expect(panel.getByTestId('perps-book-row').first()).toBeVisible();

    if (process.env.PERPS_FIT_SHOTS) await panel.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/ladder-hide-flatten-${width}.png` });

    // Hide P&L: a press masks the open and day P&L, a second shows them again.
    const hide = panel.getByTestId('perps-book-hide-pnl');
    await expect(hide).toBeVisible();
    await expect(hide).toHaveAttribute('aria-label', 'Hide P&L');
    const open = panel.getByTestId('perps-book-open-pnl');
    const before = await open.textContent();
    await hide.click();
    await expect(hide).toHaveAttribute('aria-pressed', 'true');
    await expect(open).toHaveText(/^•+$/);
    // The demo world publishes no account history, so the day P&L reads as not read: no figure shows either way.
    await expect(panel.getByTestId('perps-book-day-pnl')).not.toHaveText(/\d/);
    await hide.click();
    await expect(open).toHaveText(before ?? '');

    // The minus is off at one lot, the smallest size the stepper takes, and on above it.
    const size = panel.getByTestId('perps-book-size');
    const less = size.getByRole('button', { name: /^Less / });
    await size.locator('input').fill('0.00002');
    await expect(less).toBeEnabled();
    await less.click();
    await expect(size.locator('input')).toHaveValue('0.00001');
    await expect(less).toBeDisabled();

    // Flatten: whole inside the panel, at the foot before the zoom keys, covering nothing.
    const flatten = panel.getByTestId('perps-book-flatten');
    await expect(flatten).toBeVisible();
    await expect(flatten).toHaveText('Flatten');
    await flatten.scrollIntoViewIfNeeded();
    const fit = await panel.evaluate((root) => {
      const box = (el) => el.getBoundingClientRect();
      const f = root.querySelector('[data-testid="perps-book-flatten"]');
      const zoom = root.querySelector('[data-testid="perps-book-zoom-out"]');
      const panelBox = box(root);
      const fb = box(f);
      const zb = box(zoom);
      // What a person sees: the key itself at its centre and just inside each corner, so a key clipped by the panel's edge fails.
      const shownAt = (x, y) => {
        const hit = document.elementFromPoint(x, y);
        return hit === f || f.contains(hit);
      };
      const rect = (r) => [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n * 10) / 10);
      return {
        insideSides: fb.left >= panelBox.left && fb.right <= panelBox.right,
        shown: [
          [fb.left + fb.width / 2, fb.top + fb.height / 2],
          [fb.left + 2, fb.top + 2],
          [fb.right - 2, fb.top + 2],
          [fb.left + 2, fb.bottom - 2],
          [fb.right - 2, fb.bottom - 2],
        ].every(([x, y]) => shownAt(x, y)),
        whole: f.scrollWidth <= f.clientWidth + 1,
        beforeZoom: fb.right <= zb.left,
        sameRow: Math.abs(fb.top + fb.height / 2 - (zb.top + zb.height / 2)) <= 2,
        at: { panel: rect(panelBox), flatten: rect(fb), zoom: rect(zb) },
      };
    });
    const { at, ...seen } = fit;
    expect(seen, JSON.stringify(at)).toEqual({ insideSides: true, shown: true, whole: true, beforeZoom: true, sameRow: true });
  });
}
