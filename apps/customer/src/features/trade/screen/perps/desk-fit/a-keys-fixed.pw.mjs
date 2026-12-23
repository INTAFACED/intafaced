import { expect, test } from '@playwright/test';
import { boxOf, openTradeDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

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
    (el, groups) => ({
      ...Object.fromEntries(
        Object.entries(groups).map(([g, props]) => [g, props.map((p) => getComputedStyle(el).getPropertyValue(p)).join('|')]),
      ),
      pointer: ['hover', 'active'].filter((state) => el.matches(`:${state}`)).join(' and '),
    }),
    LOOK,
  );
const changed = (a, b) => Object.keys(LOOK).filter((g) => a[g] !== b[g]);

async function reactions(page, control) {
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  let seen;
  // The desk can redraw a control between the press and the read, and then nothing holds it: only a press that holds counts.
  await expect(async () => {
    await page.mouse.move(1, 1);
    const rest = await looks(control);
    await control.hover({ force: true });
    const over = await looks(control);
    await page.mouse.down();
    const held = await looks(control);
    await page.mouse.move(1, 1);
    await page.mouse.up();
    expect([over.pointer, held.pointer]).toEqual(['hover', 'hover and active']);
    seen = { over: changed(rest, over), held: changed(rest, held) };
  }).toPass({ timeout: 10_000 });
  return seen;
}
const still = { over: [], held: [] };

test('KEYSFIXED desk at 1710x985: the still keys change nothing under the pointer or pressed, as the redesign (issue 14433)', async ({ page }) => {
  await openTradeDesk(page, 1710, 985);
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
  const now = shown('.chart-footer .interval-now');
  expect(
    await now.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return { height: Math.round(r.height), wide: r.width >= 31.5, ends: s.paddingLeft, corners: s.borderTopLeftRadius };
    }),
  ).toEqual({ height: 32, wide: true, ends: '4px', corners: '4px' });
  expect(await reactions(page, shown('[data-testid=perps-chart-interval]'))).toEqual({ over: ['fill'], held: ['fill'] });
  const flatten = shown('[data-testid=perps-book-head-flatten]');
  await expect(flatten).toBeEnabled();
  expect(await reactions(page, flatten)).toEqual({ over: [], held: ['edge'] });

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
  const tabs = page.locator('.scan-tab').locator('visible=true');
  await expect(tabs.first()).toBeVisible();
  for (const tab of await tabs.all()) expect(await reactions(page, tab), await tab.innerText()).toEqual(still);

  const link = page.getByTestId('perps-asset-headlines').locator('.news-link').first();
  await expect(link).toBeVisible();
  expect(await reactions(page, link.locator('.news-title'))).toEqual(still);
  expect(Math.round((await boxOf(link)).height)).toBe(64);
  expect(await sized(link, 'font-size', 'font-weight')).toEqual({ 'font-size': '13px', 'font-weight': '400' });
});
