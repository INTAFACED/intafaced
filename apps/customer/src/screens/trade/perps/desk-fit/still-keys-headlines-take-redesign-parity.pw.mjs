import { expect, test } from '@playwright/test';
import { boxOf, openDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

/** One control's look, grouped as the desk's parity reading groups it: which parts change, never their values. */
const LOOK = {
  fill: ['background-color', 'background-image'],
  text: ['color', 'fill'],
  edge: ['border-top-color', 'border-bottom-color', 'border-top-width', 'border-bottom-width', 'box-shadow', 'outline-style'],
  weight: ['font-weight'],
  underline: ['text-decoration-line'],
  shape: ['opacity', 'transform', 'scale'],
};
const looks = (locator) =>
  locator.evaluate(
    (el, groups) =>
      Object.fromEntries(
        Object.entries(groups).map(([g, props]) => [g, props.map((p) => getComputedStyle(el).getPropertyValue(p)).join('|')]),
      ),
    LOOK,
  );
const changed = (a, b) => Object.keys(LOOK).filter((g) => a[g] !== b[g]);

/** What changes under the pointer, and while pressed (the pointer leaving before it lets go, so nothing is chosen). */
async function reactions(page, control) {
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.mouse.move(1, 1);
  const rest = await looks(control);
  await control.hover({ force: true });
  const over = changed(rest, await looks(control));
  await page.mouse.down();
  const held = changed(rest, await looks(control));
  await page.mouse.move(1, 1);
  await page.mouse.up();
  return { over, held };
}
const still = { over: [], held: [] };

// Issue 14433: where the redesign's control changes nothing under the pointer or pressed, ours changes nothing; the
// scanner's headlines take its measures (15 on 20, 64 tall).
test('desk at 1710x985: the still keys change nothing under the pointer or pressed, as the redesign (issue 14433)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const shown = (selector) => page.locator(selector).locator('visible=true').first();

  for (const selector of [
    '.tab-main',
    '[data-testid=perps-chart-favourites-edit]',
    '.autoscale',
    "[aria-label^='Order size from the book']",
    '[data-testid=perps-account] .lit-segmented button[aria-label]',
    '.pd-panel-grip',
  ]) {
    await expect(shown(selector), selector).toBeVisible();
    expect(await reactions(page, shown(selector)), selector).toEqual(still);
  }
  // The chosen interval beside it is drawn as his checked, unpressable item: a 32px box at least as wide, 4px ends and corners.
  const now = shown('.chart-footer .interval-now');
  expect(
    await now.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return { height: Math.round(r.height), wide: r.width >= 31.5, ends: s.paddingLeft, corners: s.borderTopLeftRadius };
    }),
  ).toEqual({ height: 32, wide: true, ends: '4px', corners: '4px' });
  // The Interval menu key lights under the pointer and pressed, as his interval_select does (10% over, 15% pressed).
  expect(await reactions(page, shown('[data-testid=perps-chart-interval]'))).toEqual({ over: ['fill'], held: ['fill'] });
  // Flatten takes no layer; held, its hold ring (how long until it acts) is drawn, as before.
  expect(await reactions(page, shown('[data-testid=perps-book-head-flatten]'))).toEqual({ over: [], held: ['edge'] });

  // Focused from the keyboard, the order size still shows where focus is: the ring goes round its stepper.
  const size = shown("[aria-label^='Order size from the book']");
  await size.focus();
  await page.keyboard.press('ArrowRight');
  expect(
    await page
      .getByTestId('perps-book-size')
      .first()
      .evaluate((e) => getComputedStyle(e).outlineStyle),
  ).toBe('solid');
  await page.keyboard.press('Escape');

  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  const move = page.locator('[data-testid=perps-settings] .lt-dialog-move').first();
  await expect(move).toBeVisible();
  expect(await reactions(page, move)).toEqual(still);
  await page.keyboard.press('Escape');

  await page.getByTestId('perps-chart-studies').first().click();
  const icon = shown('.lo-fly-icon');
  await expect(icon).toBeVisible();
  expect(await reactions(page, icon)).toEqual(still);
  await page.keyboard.press('Escape');

  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-scanner').click();
  // Every scanner tab, the chosen one and the others, changes nothing (no rule of his draws a change).
  const tabs = page.locator('.scan-tab').locator('visible=true');
  await expect(tabs.first()).toBeVisible();
  for (const tab of await tabs.all()) expect(await reactions(page, tab), await tab.innerText()).toEqual(still);

  // A headline changes nothing under the pointer either: no underline, as his.
  const link = page.getByTestId('perps-asset-headlines').locator('.news-link').first();
  await expect(link).toBeVisible();
  expect(await reactions(page, link.locator('.news-title'))).toEqual(still);
  expect(Math.round((await boxOf(link)).height)).toBe(64);
  expect(await sized(link, 'font-size', 'font-weight')).toEqual({ 'font-size': '15px', 'font-weight': '400' });
});
