import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
test.use({ reducedMotion: 'no-preference' });

const read = (locator, props) =>
  locator.evaluate((el, props) => {
    const s = getComputedStyle(el);
    const whole = (v) => v.replace(/^(-?[\d.]+)px$/, (_, n) => `${Math.round(Number(n))}px`);
    return Object.fromEntries(props.map((p) => [p, whole(s.getPropertyValue(p))]));
  }, props);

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

async function choose(page, item) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId(item).click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}

const changes = (rest, state) => Object.keys(LOOK).filter((g) => rest.look[g] !== state.look[g]);

const share = (image) => (image === 'none' ? null : Number(/\/ ([\d.]+)\)/.exec(image)?.[1] ?? 1));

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
  const [words, list] = await Promise.all([theme.locator('span').first().boundingBox(), theme.boundingBox()]);
  expect(list.x + list.width - (words.x + words.width)).toBeGreaterThanOrEqual(24);
  await expect(theme).toBeEnabled();
  const picked = await reactions(page, theme);
  expect([changes(picked.rest, picked.over), changes(picked.rest, picked.down)]).toEqual([['fill'], ['fill']]);
  await expect(page.getByTestId('perps-settings-display').getByRole('option')).toHaveText(['Dark']);
  await theme.click();
  await expect(theme).toHaveAttribute('aria-expanded', 'false');

  await page.getByTestId('perps-settings-tab-chart-display').click();
  const tick = page.getByTestId('perps-settings-chart-candleBody');
  await expect(tick).toBeVisible();
  expect((await read(tick, ['transition-duration']))['transition-duration']).toBe('0s');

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
