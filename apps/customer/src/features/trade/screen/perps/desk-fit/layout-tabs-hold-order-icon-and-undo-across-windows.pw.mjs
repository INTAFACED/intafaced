import { connectDeskWallet, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer, demoPreferences } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const strip = (page) => page.getByRole('navigation', { name: 'Layouts' });
const tab = (page, name) => strip(page).getByRole('button', { name, exact: true });
const names = (page) => strip(page).locator('.tab-main > span').allTextContents();
const shown = (page) => strip(page).locator('[aria-current="true"]');
const centre = async (key) => {
  const box = await key.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const inMenu = async (page, name, item) => {
  await tab(page, name).hover();
  await strip(page)
    .getByRole('button', { name: `${name}: layout menu`, exact: true })
    .click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
};

function account() {
  const preferences = demoPreferences();
  const answers = (page) => async () =>
    page.route(/\/api\/identity\/trpc\/preferences\.(get|set)(\?|$)/, (route) => {
      const r = route.request();
      if (answers.down && r.method() === 'POST') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
      const told = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW, preferences });
      return told
        ? route.fulfill({ status: told.status, contentType: 'application/json', body: JSON.stringify(told.json) })
        : route.fallback();
    });
  return Object.assign(answers, { down: false });
}

async function reload(page) {
  await page.reload();
  await connectDeskWallet(page);
  await expect(strip(page)).toBeVisible();
}

const open = (page, answers, path) => openDesk(page, 1440, 900, answers(page), path);

test('desk at 1440x900: a layout tab is dragged to a new place, Escape puts it back, the keyboard moves it too, and the order outlives a reload', async ({
  page,
}) => {
  const answers = account();
  await open(page, answers);
  const [first, second, third, ...rest] = await names(page);
  const was = await shown(page).textContent();

  const from = await centre(tab(page, second));
  const to = await centre(tab(page, third));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x + 12, to.y, { steps: 8 });
  await expect(strip(page).locator('[data-lifted]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(strip(page).locator('[data-lifted]')).toHaveCount(0);
  expect(await names(page)).toEqual([first, second, third, ...rest]);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x + 12, to.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => names(page)).toEqual([first, third, second, ...rest]);
  await expect(shown(page)).toHaveText(was);

  await tab(page, first).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, third)).toBeFocused();
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await expect.poll(() => names(page)).toEqual([third, first, second, ...rest]);
  await expect(tab(page, third)).toBeFocused();
  await expect(page.getByText(`${third}, layout 1 of ${3 + rest.length}`)).toBeAttached();

  for (let more = 0; more < 10; more += 1) {
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-scratch').click();
  }
  await expect(tab(page, 'New layout 10')).toHaveAttribute('aria-current', 'true');
  await strip(page).evaluate((row) => row.scrollTo({ left: row.scrollWidth, behavior: 'instant' }));
  await expect(tab(page, third)).not.toBeInViewport();
  await tab(page, 'New layout 10').focus();
  await page.keyboard.press('Home');
  await expect(tab(page, third)).toBeFocused();
  await expect(tab(page, third)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('End');
  await expect(tab(page, 'New layout 10')).toBeFocused();

  await reload(page);
  await expect.poll(async () => (await names(page)).slice(0, 3 + rest.length)).toEqual([third, first, second, ...rest]);
});

test('desk at 1440x900: a chosen icon stays with its layout, and a deleted layout comes back where it was with Undo or the undo keys', async ({
  page,
}) => {
  const answers = account();
  await open(page, answers);
  const all = await names(page);
  const name = all[1];

  await inMenu(page, name, 'Icon');
  const icons = page.getByRole('dialog', { name: `Icon for ${name}` });
  await icons.getByRole('button', { name: 'Flame' }).click();
  await expect(icons).toHaveCount(0);
  await expect(tab(page, name).locator('.lucide-flame')).toBeVisible();

  const remove = async () => {
    await inMenu(page, name, 'Delete');
    await page.getByTestId('perps-delete-confirm').click();
    await expect.poll(() => names(page)).toEqual(all.filter((one) => one !== name));
    await expect(page.getByTestId('perps-layouts-notice')).toContainText(`${name} deleted.`);
  };
  await remove();
  await expect(shown(page)).toBeFocused();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => names(page)).toEqual(all);
  await expect(tab(page, name).locator('.lucide-flame')).toBeVisible();

  await remove();
  await page.keyboard.press('Control+z');
  await expect.poll(() => names(page)).toEqual(all);

  await reload(page);
  await expect.poll(() => names(page)).toEqual(all);
  await expect(tab(page, name).locator('.lucide-flame')).toBeVisible();
});

test('two windows at 1440x900: each keeps its own open layout, both hear every change, and a layout deleted in one can be brought back in the other', async ({
  page,
  context,
}) => {
  const answers = account();
  await open(page, answers);
  const all = await names(page);
  const popup = context.waitForEvent('page');
  await inMenu(page, all[1], 'Open in new window');
  const opened = await popup;
  await opened.waitForURL(/layout=/);
  const path = new URL(opened.url());
  expect(path.searchParams.has('deskLink')).toBe(false);
  await opened.close();
  const other = await context.newPage();
  await open(other, answers, path.pathname + path.search);
  await expect(shown(other)).toHaveText(all[1]);
  await expect(shown(page)).toHaveText(all[0]);

  await inMenu(page, all[1], 'Move right');
  await expect.poll(() => names(other)).toEqual([all[0], all[2], all[1], ...all.slice(3)]);
  await expect(shown(other)).toHaveText(all[1]);

  await inMenu(other, all[1], 'Rename');
  await other.getByRole('textbox', { name: 'Layout name' }).fill('Night desk');
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(tab(page, 'Night desk')).toBeVisible();
  await expect(shown(page)).toHaveText(all[0]);

  await inMenu(page, 'Night desk', 'Delete');
  await page.getByTestId('perps-delete-confirm').click();
  await expect(other.getByTestId('perps-layouts-notice')).toContainText('Night desk was deleted in another window');
  await other.getByRole('button', { name: 'Bring back', exact: true }).click();
  await expect(tab(page, 'Night desk')).toBeVisible();
  await expect(tab(other, 'Night desk')).toBeVisible();
});

test('desk at 1440x900: the scalping template opens on a one-minute chart with a wider ladder, and its chooser stays inside the window', async ({
  page,
}) => {
  await open(page, account());
  const ladder = page.locator('.sm-cell[data-kind="depth"]');
  const before = (await ladder.boundingBox()).width;
  await page.getByTestId('perps-layout-add').click();
  const chooser = page.getByRole('dialog', { name: 'New layout' });
  const box = await chooser.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1440);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  await page.getByTestId('perps-preset-scalping').click();
  await expect(shown(page)).toHaveText('Scalping');
  await expect(shown(page).locator('.lucide-zap')).toBeVisible();
  await expect.poll(async () => (await ladder.boundingBox()).width).toBeGreaterThan(before + 20);
});

test('desk at 1440x900: a save the account doesn’t take says so without moving the desk, and goes through by itself once the account answers', async ({
  page,
}) => {
  const answers = account();
  await open(page, answers);
  const all = await names(page);
  const chart = page.locator('.sm-cell[data-kind="chart"]').first();
  const before = await chart.boundingBox();
  answers.down = true;
  await inMenu(page, all[0], 'Move right');
  await expect.poll(() => names(page)).toEqual([all[1], all[0], ...all.slice(2)]);
  const notice = page.getByTestId('perps-layouts-problem');
  await expect(notice).toContainText('safe on this computer');
  expect(await chart.boundingBox()).toEqual(before);
  answers.down = false;
  await expect(notice).toHaveCount(0, { timeout: 20_000 });
  await reload(page);
  await expect.poll(() => names(page)).toEqual([all[1], all[0], ...all.slice(2)]);
});
