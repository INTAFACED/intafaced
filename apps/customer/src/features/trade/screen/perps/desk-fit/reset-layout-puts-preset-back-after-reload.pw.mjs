import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 13358: a layout made from a preset is reset from any panel's menu after a panel was added, one removed, one moved
// and a border dragged: it is the preset again, its panels, places and sizes, and still so after a reload. Before, Reset
// went grey for good once a panel was added or removed.
test('desk at 1440x900: Reset layout puts Chart focus back after a panel added, one removed, one moved and a border dragged, and a reload keeps it', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  const frame = page.getByTestId('perps-frame');
  /** Each panel's place and size, by its test id, rounded to the pixel. */
  const panels = () =>
    frame.locator('section.pd-panel').evaluateAll((els) =>
      Object.fromEntries(
        els
          .map((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return [el.getAttribute('data-testid'), [x, y, width, height].map(Math.round)];
          })
          .sort(([a], [b]) => a.localeCompare(b)),
      ),
    );
  const menuOf = async (testId) => {
    await page.getByTestId(testId).getByRole('button', { name: 'Panel menu' }).click();
    return page.getByRole('menu');
  };
  const shot = (name) =>
    process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-1440.png` }) : undefined;

  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-chart-focus').click();
  await expect(frame.locator('section.pd-panel')).toHaveCount(3);
  const preset = await panels();
  const ids = Object.keys(preset);
  expect(ids).toHaveLength(3);

  // As the preset, Reset has nothing to do, and says so.
  let menu = await menuOf(ids[0]);
  await expect(menu.getByRole('menuitem', { name: 'Reset layout (already as its preset)', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');

  // A border dragged: the order column's, two grid steps.
  const border = frame.getByRole('separator', { name: 'Resize the order column' });
  await border.focus();
  await border.press('ArrowLeft');
  await border.press('ArrowLeft');
  await expect.poll(panels).not.toEqual(preset);

  // A panel added from the gallery: the ladder.
  await page.getByTestId('perps-panel-add').click();
  await page.getByTestId('perps-gallery-depth').click();
  await page.keyboard.press('Escape');
  await expect(frame.locator('section.pd-panel')).toHaveCount(4);
  const ladder = Object.keys(await panels()).find((id) => !ids.includes(id));
  expect(ladder).toBeTruthy();

  // A panel moved: the ladder trades places with its neighbour through its menu.
  menu = await menuOf(ladder);
  const move = menu.getByRole('menuitem', { name: /^Move (left|right|up|down)$/ }).first();
  await move.click();

  // A panel removed: the positions.
  const positions = ids.find((id) => id !== ladder && /positions|blotter/.test(id));
  expect(positions, `a positions panel among ${ids.join(', ')}`).toBeTruthy();
  menu = await menuOf(positions);
  await menu.getByRole('menuitem', { name: 'Remove panel', exact: true }).click();
  await expect(page.getByTestId(positions)).toHaveCount(0);
  await expect(frame.locator('section.pd-panel')).toHaveCount(3);
  await shot('reset-before');

  // Reset, from any panel's menu: the preset again.
  menu = await menuOf(ids.find((id) => id !== positions));
  const reset = menu.getByRole('menuitem', { name: 'Reset layout', exact: true });
  await expect(reset).toBeEnabled();
  await reset.click();
  await expect.poll(panels).toEqual(preset);
  await shot('reset-after');

  // Kept: after a reload the layout is still the preset, its Reset with nothing to do.
  await page.reload();
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect(page.getByRole('navigation', { name: 'Layouts' }).locator('[aria-current="true"]')).toHaveText(/Chart focus/);
  await expect.poll(panels, { timeout: 15_000 }).toEqual(preset);
  menu = await menuOf(ids[0]);
  await expect(menu.getByRole('menuitem', { name: 'Reset layout (already as its preset)', exact: true })).toBeDisabled();
});
