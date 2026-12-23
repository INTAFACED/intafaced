import { useDemoNode, openDesk } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const pressOptionN = (page) =>
  page.evaluate(
    () =>
      !document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Dead', code: 'KeyN', altKey: true, bubbles: true, cancelable: true }),
      ),
  );

async function openBuySheet(page) {
  await openDesk(page, 1280, 900);
  const price = page.getByTestId('perps-ticket').getByRole('textbox', { name: 'Price', exact: true });
  await price.fill('58400');
  await price.press('Control+k');
  const search = page.locator('.finder-dialog input[name="global-search"]');
  await search.fill('purr');
  await expect(page.locator('.finder-dialog [data-market="PURR-USDC"]')).toBeVisible();
  await page.keyboard.press('Control+Enter');
  return { price, search, sheet: page.locator('.finder-buy').getByRole('dialog') };
}

test('keys pressed while the buy sheet is still loading reach nothing behind it, and Escape or the shortcut goes back to the search', async ({
  page,
}) => {
  let load;
  const asked = new Promise((resolve) => {
    load = resolve;
  });
  await page.route(/\/VenueTrade-[^/]*\.js$/, async (route) => {
    await asked;
    await route.continue();
  });
  const { price, search, sheet } = await openBuySheet(page);
  await expect(search).toHaveCount(0);
  const shownLayout = page.getByTestId('perps-layouts').locator('[aria-current="true"]');
  const layout = await shownLayout.innerText();
  for (const key of ['b', 's', '5', 'Enter', 'Alt+2']) await page.keyboard.press(key);
  expect(await pressOptionN(page)).toBe(true);
  await expect(shownLayout).toHaveText(layout);
  await expect(price).toHaveValue('58400');
  await expect(page.getByTestId('venue-review')).toHaveCount(0);
  for (const cancel of ['Escape', 'Control+k']) {
    await page.keyboard.press(cancel);
    await expect(search).toHaveValue('purr');
    await page.keyboard.press('Control+Enter');
    await expect(search).toHaveCount(0);
  }
  load();
  await expect(sheet).toBeVisible();
  await expect(price).toHaveValue('58400');
  const review = sheet.getByRole('button', { name: 'Review buy' });
  await expect(review).toBeVisible();
  await expect(review).toBeDisabled();
  const [outer, keys, name] = await Promise.all(
    [sheet, sheet.locator('.finder-capsule--keys'), sheet.locator('.finder-capsule--name')].map((part) => part.boundingBox()),
  );
  expect(name.x - outer.x, 'the name of the order keeps clear of the sheet’s edge').toBeGreaterThanOrEqual(8);
  expect(outer.x + outer.width - (keys.x + keys.width), 'the keys sit at the end, clear of the edge').toBeLessThanOrEqual(40);
  expect(outer.x + outer.width - (keys.x + keys.width)).toBeGreaterThanOrEqual(8);
  const emptyFrame = await sheet.locator('.app-field__in').evaluate((field) => getComputedStyle(field, '::placeholder').boxShadow);
  expect(emptyFrame, 'an empty amount draws no second frame inside its own').toBe('none');
});

test('keys pressed while the command window is still loading go to its search, never to the order', async ({ page }) => {
  let load;
  const asked = new Promise((resolve) => {
    load = resolve;
  });
  await page.route(/\/Finder-[^/]*\.js$/, async (route) => {
    await asked;
    await route.continue();
  });
  await openDesk(page, 1280, 900);
  const ticket = page.getByTestId('perps-ticket');
  const price = ticket.getByRole('textbox', { name: 'Price', exact: true });
  const size = ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true });
  await size.fill('0.012');
  await price.fill('58400');
  const held = await price.evaluate((field) => {
    const press = (init) => !field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    return press({ key: 'k', ctrlKey: true }) && press({ key: 'e' });
  });
  expect(held, 'the very next key after the shortcut is already held').toBe(true);
  await page.keyboard.type('th1');
  const shownLayout = page.getByTestId('perps-layouts').locator('[aria-current="true"]');
  const layout = await shownLayout.innerText();
  for (const key of ['Backspace', 'ArrowUp', 'Enter', 'Alt+2', 'Control+z']) await page.keyboard.press(key);
  expect(await pressOptionN(page), 'Option+N on a Mac says Dead, and is held too').toBe(true);
  const pasted = await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '-p');
    const field = document.activeElement;
    return {
      typing: field instanceof HTMLInputElement,
      held: !field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })),
    };
  });
  expect(pasted, 'no order field has the cursor, and a paste goes to the search').toEqual({ typing: false, held: true });
  await expect(shownLayout).toHaveText(layout);
  await expect(page.getByTestId('perps-layouts').getByRole('dialog')).toHaveCount(0);
  await expect(price).toHaveValue('58400');
  await expect(size).toHaveValue('0.012');
  await expect(page.getByTestId('venue-review')).toHaveCount(0);
  load();
  const search = page.locator('.finder-dialog input[name="global-search"]');
  await expect(search).toHaveValue('eth-p');
  await expect(search).toBeFocused();
  await page.keyboard.type('erp');
  await expect(search).toHaveValue('eth-perp');
  await expect(price).toHaveValue('58400');
  await expect(page.getByTestId('venue-review')).toHaveCount(0);
});
