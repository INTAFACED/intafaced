import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
// Motion is the point here: the browser's reduced-motion answer would hide a fade.
test.use({ reducedMotion: 'no-preference' });

/** The computed values of `props` on one element. */
const read = (locator, props) =>
  locator.evaluate((el, props) => {
    const s = getComputedStyle(el);
    // A length in rem lands a hair off a whole pixel (6.0004px): read it to the pixel.
    const whole = (v) => v.replace(/^(-?[\d.]+)px$/, (_, n) => `${Math.round(Number(n))}px`);
    return Object.fromEntries(props.map((p) => [p, whole(s.getPropertyValue(p))]));
  }, props);

/** One control at rest, under the pointer and held down: its layer (background-image) and its text colour in each. */
async function reactions(page, control) {
  const props = ['background-image', 'color'];
  await page.mouse.move(2, 2);
  const rest = await read(control, props);
  await control.hover();
  const over = await read(control, props);
  await page.mouse.down();
  const down = await read(control, props);
  await page.mouse.up();
  return { rest, over, down };
}

/** The layer's share of text 1, read from a `linear-gradient(colour / a, ...)`; null when there is none. */
const share = (image) => (image === 'none' ? null : Number(/\/ ([\d.]+)\)/.exec(image)?.[1] ?? 1));

// Issue 13772: the settings dialog's close key, its Theme list, its tick boxes and the shortcuts' group tabs react as the
// redesign's controls do (issue 13051): at once, with no fade; the group tabs under the pointer take a layer of text 1
// at 10%, held 15%, the words keeping their colour. The close key's corners are 6, the group tabs' 4; the Theme list leaves room for its
// chevron at its end (10 and 28).
test('desk settings and shortcuts: the close key, Theme list, ticks and group tabs react at once, as the redesign', async ({ page }) => {
  await openDesk(page, 1710, 985, () => routeDeskSettings(page));
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  const dialog = page.getByTestId('perps-settings');
  await expect(page.getByTestId('perps-settings-display')).toBeVisible();

  const close = dialog.locator('.lt-sheet-head > button');
  expect(await read(close, ['border-top-left-radius', 'transition-duration'])).toEqual({
    'border-top-left-radius': '6px',
    'transition-duration': '0s',
  });

  const theme = page.getByTestId('perps-settings-display').locator('.lt-select-button');
  expect(await read(theme, ['padding-left', 'padding-right', 'transition-duration'])).toEqual({
    'padding-left': '10px',
    'padding-right': '28px',
    'transition-duration': '0s',
  });
  // Dark is the beta's only theme: the list offers it alone and reacts as the redesign's (issue 14334), its layer under the
  // pointer and held, and held its edge too.
  await expect(theme).toBeEnabled();
  const picked = await reactions(page, theme);
  expect([share(picked.rest['background-image']), share(picked.over['background-image']), share(picked.down['background-image'])]).toEqual([
    null,
    0.1,
    0.15,
  ]);

  await page.getByTestId('perps-settings-tab-chart-display').click();
  const tick = page.getByTestId('perps-settings-chart-candleBody');
  await expect(tick).toBeVisible();
  expect((await read(tick, ['transition-duration']))['transition-duration']).toBe('0s');

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-shortcuts').click();
  const tab = page.getByTestId('perps-shortcuts-tab-trading');
  await expect(tab).toBeVisible();
  expect((await read(tab, ['border-top-left-radius']))['border-top-left-radius']).toBe('4px');
  const tabbed = await reactions(page, tab);
  expect([share(tabbed.rest['background-image']), share(tabbed.over['background-image']), share(tabbed.down['background-image'])]).toEqual([
    null,
    0.1,
    0.15,
  ]);
  expect(new Set([tabbed.rest.color, tabbed.over.color, tabbed.down.color]).size).toBe(1);
});
