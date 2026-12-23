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
    (el, groups) =>
      Object.fromEntries(
        Object.entries(groups).map(([g, props]) => [g, props.map((p) => getComputedStyle(el).getPropertyValue(p)).join('|')]),
      ),
    LOOK,
  );
const changed = (a, b) => Object.keys(LOOK).filter((g) => a[g] !== b[g]);

async function reactions(page, control) {
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.mouse.move(1, 1);
  const rest = await looks(control);
  await control.hover({ force: true });
  const over = changed(rest, await looks(control));
  const before = await control.elementHandle();
  await page.mouse.down();
  const held = changed(rest, await looks(control));
  const why = await control.evaluate((el, old) => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      same: el === old, oldStays: old.isConnected, hover: el.matches(':hover'), active: el.matches(':active'), disabled: el.disabled,
      top: at === el || el.contains(at) ? 'itself' : (at?.outerHTML ?? '').slice(0, 160), box: [r.left, r.top, r.width, r.height].map(Math.round).join(),
    };
  }, before);
  await page.waitForTimeout(250);
  const later = changed(rest, await looks(control));
  await page.mouse.move(1, 1);
  await page.mouse.up();
  seen.push({ control: String(control).slice(0, 90), over, held, later, ...why });
  return { over, held };
}
const still = { over: [], held: [] };
const seen = [];
const soft = expect.configure({ soft: true });

test.afterEach(() => {
  for (const one of seen) console.log('SEEN', JSON.stringify(one));
  seen.length = 0;
});

test('KEYSNOW desk at 1710x985: the still keys change nothing under the pointer or pressed, as the redesign (issue 14433)', async ({ page }) => {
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
    soft(await reactions(page, shown(selector)), selector).toEqual(still);
  }
  const now = shown('.chart-footer .interval-now');
  expect(
    await now.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return { height: Math.round(r.height), wide: r.width >= 31.5, ends: s.paddingLeft, corners: s.borderTopLeftRadius };
    }),
  ).toEqual({ height: 32, wide: true, ends: '4px', corners: '4px' });
  soft(await reactions(page, shown('[data-testid=perps-chart-interval]'))).toEqual({ over: ['fill'], held: ['fill'] });
  const flatten = shown('[data-testid=perps-book-head-flatten]');
  await expect(flatten).toBeEnabled();
  soft(await reactions(page, flatten)).toEqual({ over: [], held: ['edge'] });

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
  soft(await reactions(page, move)).toEqual(still);
  await page.keyboard.press('Escape');

  await page.getByTestId('perps-chart-studies').first().click();
  const icon = shown('.lo-fly-icon');
  await expect(icon).toBeVisible();
  soft(await reactions(page, icon)).toEqual(still);
  await page.keyboard.press('Escape');

  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-scanner').click();
  const tabs = page.locator('.scan-tab').locator('visible=true');
  await expect(tabs.first()).toBeVisible();
  for (const tab of await tabs.all()) soft(await reactions(page, tab), await tab.innerText()).toEqual(still);

  const link = page.getByTestId('perps-asset-headlines').locator('.news-link').first();
  await expect(link).toBeVisible();
  soft(await reactions(page, link.locator('.news-title'))).toEqual(still);
  expect(Math.round((await boxOf(link)).height)).toBe(64);
  expect(await sized(link, 'font-size', 'font-weight')).toEqual({ 'font-size': '13px', 'font-weight': '400' });
});
