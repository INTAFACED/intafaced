import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 13869: in a ladder panel added from the gallery, Long, the size and Short share three equal columns; the size's
// −, value and + stay inside the size's own column, none under Short, and + takes a click.
for (const [width, height] of [
  [1440, 900],
  [1710, 985],
]) {
  test(`desk at ${width}x${height}: the ladder panel's size stepper is whole and uncovered, and its + takes a click`, async ({ page }) => {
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

    const m = await panel.evaluate((root) => {
      const size = root.querySelector('[data-testid="perps-book-size"]');
      const short = root.querySelector('[data-testid="perps-book-short"]');
      const [less, more] = size.querySelectorAll('button');
      const input = size.querySelector('input');
      const box = (el) => el.getBoundingClientRect();
      // Whole: inside the size's own box. Uncovered: the topmost element at each corner and the middle is the part itself.
      const part = (el) => {
        const b = box(el);
        const inside = b.left >= box(size).left - 0.5 && b.right <= box(size).right + 0.5 && b.right <= box(short).left + 0.5;
        // Probed 4px in from each corner, past the keys' 3px rounding, where a point falls through to the track itself.
        const points = [
          [b.left + 4, b.top + 4],
          [b.right - 4, b.top + 4],
          [b.left + 4, b.bottom - 4],
          [b.right - 4, b.bottom - 4],
          [b.left + b.width / 2, b.top + b.height / 2],
        ];
        const covered = points
          .map(([x, y]) => [x, y, document.elementFromPoint(x, y)])
          .filter(([, , top]) => !(top && (top === el || el.contains(top))))
          .map(([x, y, top]) => `${Math.round(x)},${Math.round(y)} ${top ? top.outerHTML.slice(0, 120) : 'nothing'}`);
        return { width: b.width, inside, covered };
      };
      return { less: part(less), input: part(input), more: part(more) };
    });
    const at = JSON.stringify(m);
    for (const key of ['less', 'input', 'more']) {
      expect(m[key].width, `${key} ${at}`).toBeGreaterThan(0);
      expect(m[key].inside, `${key} ${at}`).toBe(true);
      expect(m[key].covered, `${key} ${at}`).toEqual([]);
    }

    const value = panel.getByTestId('perps-book-size').locator('input');
    const before = Number(await value.inputValue());
    await panel
      .getByTestId('perps-book-size')
      .getByRole('button', { name: /^More / })
      .click({ timeout: 5_000 });
    await expect.poll(async () => Number(await value.inputValue())).toBeGreaterThan(before);
  });
}
