import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 13323: a layout the trader arranged is theirs to rename and delete, and the desk keeps what they did after a
// reload: the new name stays, a deleted layout stays gone, and only the one they chose goes. Deleting asks first; the last
// layout can't be deleted; the layout keys (Alt with an arrow or a number, Alt+N) switch layouts and open the chooser.
// Controls are found by their names, not their place: the desk is still moving.

const layoutsOf = (page) => page.getByRole('navigation', { name: 'Layouts' });

/** Each layout tab's name, in the strip's order. */
const tabNames = (page) =>
  layoutsOf(page)
    .getByRole('button')
    .evaluateAll((els) =>
      els.filter((el) => !(el.getAttribute('aria-label') ?? '').endsWith(': layout menu')).map((el) => (el.textContent ?? '').trim()),
    );

/** The shown layout's name. */
const shownName = (page) => layoutsOf(page).locator('[aria-current="true"]');

/** One layout's menu, opened from its tab. */
async function layoutMenu(page, name) {
  await layoutsOf(page)
    .getByRole('button', { name: `${name}: layout menu`, exact: true })
    .click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

/** The desk opened again from a reload, its wallet connected. */
async function reload(page) {
  await page.reload();
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect(layoutsOf(page)).toBeVisible();
}

test('desk at 1440x900: a layout made from a preset is renamed and keeps its name after a reload; deleting it asks first, removes only it, and it stays gone after a reload', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  const first = await tabNames(page);
  expect(first.length).toBeGreaterThan(1);

  // A layout from the Chart focus preset, shown at once.
  await page.getByTestId('perps-layout-add').click();
  await page.getByRole('dialog', { name: 'New layout' }).getByTestId('perps-preset-chart-focus').click();
  const made = 'Chart focus 2';
  await expect(shownName(page)).toHaveText(made);
  await expect.poll(() => tabNames(page)).toEqual([...first, made]);

  // Renamed: the field starts with its name; Save takes the new one.
  let menu = await layoutMenu(page, made);
  await menu.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  const rename = page.getByRole('dialog', { name: `Rename ${made}` });
  const field = rename.getByRole('textbox', { name: 'Layout name' });
  await expect(field).toHaveValue(made);
  await field.fill('Scalping desk');
  await rename.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(rename).toHaveCount(0);
  await expect(shownName(page)).toHaveText('Scalping desk');
  await expect.poll(() => tabNames(page)).toEqual([...first, 'Scalping desk']);

  // Kept: after a reload the new name is there, and the old one is not.
  await reload(page);
  await expect.poll(() => tabNames(page), { timeout: 15_000 }).toEqual([...first, 'Scalping desk']);
  await expect(shownName(page)).toHaveText('Scalping desk');

  // Delete asks first: Cancel leaves every layout as it was.
  menu = await layoutMenu(page, 'Scalping desk');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  let ask = page.getByRole('alertdialog', { name: 'Delete Scalping desk?' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('This cannot be undone.');
  await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => tabNames(page)).toEqual([...first, 'Scalping desk']);

  // Delete, answered: only that layout goes, and the one before it is shown.
  menu = await layoutMenu(page, 'Scalping desk');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  ask = page.getByRole('alertdialog', { name: 'Delete Scalping desk?' });
  await ask.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => tabNames(page)).toEqual(first);
  await expect(shownName(page)).toHaveText(first.at(-1));

  // Gone for good: after a reload the desk holds the layouts it started with, and only those.
  await reload(page);
  await expect.poll(() => tabNames(page), { timeout: 15_000 }).toEqual(first);
});

test('desk at 1440x900: Alt with an arrow and Alt with a number switch layouts, Alt+N opens the new-layout chooser, and the last layout left cannot be deleted', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  const names = await tabNames(page);
  expect(names.length).toBeGreaterThan(2);
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));

  // Alt with a number: that layout.
  await page.keyboard.press('Alt+Digit2');
  await expect(shownName(page)).toHaveText(names[1]);
  await page.keyboard.press('Alt+Digit1');
  await expect(shownName(page)).toHaveText(names[0]);

  // Alt with an arrow: the next one, and round from the first to the last.
  await page.keyboard.press('Alt+ArrowRight');
  await expect(shownName(page)).toHaveText(names[1]);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(shownName(page)).toHaveText(names[0]);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(shownName(page)).toHaveText(names.at(-1));
  await page.keyboard.press('Alt+ArrowRight');
  await expect(shownName(page)).toHaveText(names[0]);

  // Alt+N: the new-layout chooser; Escape closes it with nothing made.
  const chooser = page.getByRole('dialog', { name: 'New layout' });
  await page.keyboard.press('Alt+KeyN');
  await expect(chooser).toBeVisible();
  await expect(chooser.getByRole('button', { name: /^Start from scratch/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await expect.poll(() => tabNames(page)).toEqual(names);

  // Every layout but one deleted, each asked first.
  for (const name of names.slice(0, -1)) {
    const menu = await layoutMenu(page, name);
    await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    const ask = page.getByRole('alertdialog', { name: `Delete ${name}?` });
    await ask.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(ask).toHaveCount(0);
  }
  const last = names.at(-1);
  await expect.poll(() => tabNames(page)).toEqual([last]);

  // The last one left: its Delete is off and says why, and it is still there.
  const menu = await layoutMenu(page, last);
  await expect(menu.getByRole('menuitem', { name: 'Delete (the last layout stays)', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect.poll(() => tabNames(page)).toEqual([last]);
  await expect(shownName(page)).toHaveText(last);
});
