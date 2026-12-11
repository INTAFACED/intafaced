import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const layoutsOf = (page) => page.getByRole('navigation', { name: 'Layouts' });

const tabNames = (page) =>
  layoutsOf(page)
    .getByRole('button')
    .evaluateAll((els) =>
      els.filter((el) => !(el.getAttribute('aria-label') ?? '').endsWith(': layout menu')).map((el) => (el.textContent ?? '').trim()),
    );

const shownName = (page) => layoutsOf(page).locator('[aria-current="true"]');

async function layoutMenu(page, name) {
  await layoutsOf(page)
    .getByRole('button', { name: `${name}: layout menu`, exact: true })
    .click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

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

  await page.getByTestId('perps-layout-add').click();
  await page.getByRole('dialog', { name: 'New layout' }).getByTestId('perps-preset-chart-focus').click();
  const made = 'Chart focus 2';
  await expect(shownName(page)).toHaveText(made);
  await expect.poll(() => tabNames(page)).toEqual([...first, made]);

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

  await reload(page);
  await expect.poll(() => tabNames(page), { timeout: 15_000 }).toEqual([...first, 'Scalping desk']);
  await expect(shownName(page)).toHaveText('Scalping desk');

  menu = await layoutMenu(page, 'Scalping desk');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  let ask = page.getByRole('alertdialog', { name: 'Delete Scalping desk?' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('This cannot be undone.');
  await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => tabNames(page)).toEqual([...first, 'Scalping desk']);

  menu = await layoutMenu(page, 'Scalping desk');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  ask = page.getByRole('alertdialog', { name: 'Delete Scalping desk?' });
  await ask.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => tabNames(page)).toEqual(first);
  await expect(shownName(page)).toHaveText(first.at(-1));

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

  await page.keyboard.press('Alt+Digit2');
  await expect(shownName(page)).toHaveText(names[1]);
  await page.keyboard.press('Alt+Digit1');
  await expect(shownName(page)).toHaveText(names[0]);

  await page.keyboard.press('Alt+ArrowRight');
  await expect(shownName(page)).toHaveText(names[1]);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(shownName(page)).toHaveText(names[0]);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(shownName(page)).toHaveText(names.at(-1));
  await page.keyboard.press('Alt+ArrowRight');
  await expect(shownName(page)).toHaveText(names[0]);

  const chooser = page.getByRole('dialog', { name: 'New layout' });
  await page.keyboard.press('Alt+KeyN');
  await expect(chooser).toBeVisible();
  await expect(chooser.getByRole('button', { name: /^Start from scratch/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await expect.poll(() => tabNames(page)).toEqual(names);

  for (const name of names.slice(0, -1)) {
    const menu = await layoutMenu(page, name);
    await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    const ask = page.getByRole('alertdialog', { name: `Delete ${name}?` });
    await ask.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(ask).toHaveCount(0);
  }
  const last = names.at(-1);
  await expect.poll(() => tabNames(page)).toEqual([last]);

  const menu = await layoutMenu(page, last);
  await expect(menu.getByRole('menuitem', { name: 'Delete (the last layout stays)', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect.poll(() => tabNames(page)).toEqual([last]);
  await expect(shownName(page)).toHaveText(last);
});
