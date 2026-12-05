import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The ladder and the account's Today, as the redesign's pictures (S18, S21) draw them: the ladder's Hide P&L
// key after its position and order lines masks its figures and shows them again; its minus is off at the smallest size;
// its Flatten sits whole at the foot beside the zoom keys; the account's Today carries its % beside the amount.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the ladder hides its P&L, its minus is off at the smallest size, Flatten shows, Today has its %`, async ({
    page,
  }) => {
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
    await expect(panel.getByTestId('perps-book-day-pnl')).toHaveText(/^•+$/);
    await hide.click();
    await expect(open).toHaveText(before ?? '');

    // The minus is off at the smallest size, on once the size is larger.
    const size = panel.getByTestId('perps-book-size');
    const less = size.getByRole('button', { name: /^Less / });
    const more = size.getByRole('button', { name: /^More / });
    await expect(less).toBeDisabled();
    await more.click();
    await expect(less).toBeEnabled();
    await less.click();
    await expect(less).toBeDisabled();

    // Flatten: whole inside the panel, at the foot before the zoom keys, covering nothing.
    const flatten = panel.getByTestId('perps-book-flatten');
    await expect(flatten).toBeVisible();
    await expect(flatten).toHaveText('Flatten');
    const fit = await panel.evaluate((root) => {
      const box = (el) => el.getBoundingClientRect();
      const f = root.querySelector('[data-testid="perps-book-flatten"]');
      const zoom = root.querySelector('[data-testid="perps-book-zoom-out"]');
      const panelBox = box(root);
      const fb = box(f);
      const hit = document.elementFromPoint(fb.left + fb.width / 2, fb.top + fb.height / 2);
      return {
        inside: fb.left >= panelBox.left && fb.right <= panelBox.right && fb.top >= panelBox.top && fb.bottom <= panelBox.bottom,
        whole: f.scrollWidth <= f.clientWidth + 1,
        beforeZoom: fb.right <= box(zoom).left,
        sameRow: Math.abs(fb.top + fb.height / 2 - (box(zoom).top + box(zoom).height / 2)) <= 2,
        uncovered: hit === f || f.contains(hit),
      };
    });
    expect(fit).toEqual({ inside: true, whole: true, beforeZoom: true, sameRow: true, uncovered: true });

    // The account's Today: the amount, then its % in brackets.
    const today = page.getByTestId('perps-account-today');
    await expect(today).toBeVisible();
    await expect(today.getByTestId('perps-account-today-pct')).toHaveText(/^\([+−]?\d+\.\d{2}%\)$/);
  });
}
