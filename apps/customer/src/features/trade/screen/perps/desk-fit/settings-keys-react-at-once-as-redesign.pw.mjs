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

/** One control's fill, words and edge, grouped as the desk's parity reading groups them. */
const LOOK = {
  fill: ['background-color', 'background-image'],
  text: ['color'],
  edge: ['border-top-color', 'border-bottom-color', 'box-shadow', 'outline-style'],
};
const looks = (locator) =>
  locator.evaluate(
    (el, groups) =>
      Object.fromEntries(
        Object.entries(groups).map(([g, props]) => [g, props.map((p) => getComputedStyle(el).getPropertyValue(p)).join('|')]),
      ),
    LOOK,
  );

/** One control at rest, under the pointer and held down: its layer (background-image), its text colour and its whole look in each. */
async function reactions(page, control) {
  const props = ['background-image', 'color'];
  await page.mouse.move(2, 2);
  const rest = { ...(await read(control, props)), look: await looks(control) };
  await control.hover();
  const over = { ...(await read(control, props)), look: await looks(control) };
  await page.mouse.down();
  const down = { ...(await read(control, props)), look: await looks(control) };
  await page.mouse.up();
  return { rest, over, down };
}

/** Which of fill, text and edge differ from rest to `state`. */
/**
 * Opens a choice of the settings key's menu with motion off, then turns it back on (issue 14760). With motion the menu
 * drops 2.5rem into place over 100ms, starting over the key itself: on a busy runner Playwright's press could land on an
 * item before it settled, so the release fell beside it and nothing opened, or the release of the key's own press landed
 * on Settings. The menu's motion is not what this test reads; the dialog's and the sheet's controls are.
 */
async function choose(page, item) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId(item).click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}

const changes = (rest, state) => Object.keys(LOOK).filter((g) => rest.look[g] !== state.look[g]);

/** The layer's share of text 1, read from a `linear-gradient(colour / a, ...)`; null when there is none. */
const share = (image) => (image === 'none' ? null : Number(/\/ ([\d.]+)\)/.exec(image)?.[1] ?? 1));

// Issue 13772: the settings dialog's close key, its Theme list, its tick boxes and the shortcuts' group tabs react as
// the redesign's controls do (issue 13051): at once, with no fade; the group tabs under the pointer take a layer of
// text 1 at 10%, held 15%, the words keeping their colour. Issue 13828, as the redesign's recorded settings measure:
// the close key's corners are 4 and only its fill reacts, its edge and cross staying; the page keys are 12 before their
// words and 4 after, with corners of 4; the Theme list is 8 on either side with corners of 4, its words stopping short
// of its chevron, and like the redesign's it is open to the pointer and its fill reacts (it offers Dark alone: the beta
// is dark only). The group tabs' corners are 4.
test('desk settings and shortcuts: the close key, Theme list, ticks and group tabs react at once, as the redesign', async ({ page }) => {
  await openDesk(page, 1710, 985, () => routeDeskSettings(page));
  await choose(page, 'perps-menu-settings');
  const dialog = page.getByTestId('perps-settings');
  await expect(page.getByTestId('perps-settings-display')).toBeVisible();

  const close = dialog.locator('.lt-sheet-head > button');
  expect(await read(close, ['border-top-left-radius', 'transition-duration'])).toEqual({
    'border-top-left-radius': '4px',
    'transition-duration': '0s',
  });

  const pageKey = page.getByTestId('perps-settings-tab-orders');
  expect(await read(pageKey, ['padding-left', 'padding-right', 'border-top-left-radius'])).toEqual({
    'padding-left': '12px',
    'padding-right': '4px',
    'border-top-left-radius': '4px',
  });

  const theme = page.getByTestId('perps-settings-display').locator('.lt-select-button');
  expect(await read(theme, ['padding-left', 'padding-right', 'border-top-left-radius', 'transition-duration'])).toEqual({
    'padding-left': '8px',
    'padding-right': '8px',
    'border-top-left-radius': '4px',
    'transition-duration': '0s',
  });
  // The words end before the chevron drawn at the list's end (12 from it, 8 wide).
  const [words, list] = await Promise.all([theme.locator('span').first().boundingBox(), theme.boundingBox()]);
  expect(list.x + list.width - (words.x + words.width)).toBeGreaterThanOrEqual(24);
  await expect(theme).toBeEnabled();
  const picked = await reactions(page, theme);
  // Held, its layer alone, as the redesign's.
  expect([changes(picked.rest, picked.over), changes(picked.rest, picked.down)]).toEqual([['fill'], ['fill']]);
  // The press opened the list, Dark its one choice; a second shuts it.
  await expect(page.getByTestId('perps-settings-display').getByRole('option')).toHaveText(['Dark']);
  await theme.click();
  await expect(theme).toHaveAttribute('aria-expanded', 'false');

  await page.getByTestId('perps-settings-tab-chart-display').click();
  const tick = page.getByTestId('perps-settings-chart-candleBody');
  await expect(tick).toBeVisible();
  expect((await read(tick, ['transition-duration']))['transition-duration']).toBe('0s');

  // Pressing the close key last: it shuts the dialog.
  const shut = await reactions(page, close);
  expect([changes(shut.rest, shut.over), changes(shut.rest, shut.down)]).toEqual([['fill'], ['fill']]);
  await expect(dialog).toHaveCount(0);
  await choose(page, 'perps-menu-shortcuts');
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
