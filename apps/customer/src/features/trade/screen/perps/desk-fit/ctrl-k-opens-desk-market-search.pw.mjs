import { node, useDemoNode, connectDeskWallet, openDesk } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

for (const keys of ['Control+k', 'Meta+k']) {
  test(`desk at 1440x900: ${keys} opens the market search, and eth with Enter shows ETH-PERP`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/futures?symbol=BTC-PERP');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    const field = page.getByTestId('perps-chart').locator('input.chart-symbol');
    await expect(field).toHaveValue('BTC-PERP');
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await expect(field).not.toBeFocused();
    await page.keyboard.press(keys);
    const search = page.locator('.finder-dialog input[name="global-search"]');
    await expect(search).toBeFocused();
    await expect(page.getByTestId('perps-chart-search')).toBeHidden();
    await search.fill('eth');
    await expect(page.locator('.finder-dialog [role="option"][aria-selected="true"]')).toHaveAttribute('data-market', 'ETH-PERP');
    await search.press('Enter');
    await expect(search).toHaveCount(0);
    await expect(field).toHaveValue('ETH-PERP');
    await expect.poll(() => new URL(page.url()).searchParams.get('symbol')).toBe('ETH-PERP');
    await page.keyboard.press('/');
    await expect(field).toBeFocused();
    await expect(page.getByTestId('perps-chart-search')).toBeVisible();
    await page.keyboard.type('btc');
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue('BTC-PERP');
    await expect.poll(() => new URL(page.url()).searchParams.get('symbol')).toBe('BTC-PERP');
  });
}

test('cancel a search in the middle of a limit order and resume typing in the same field', async ({ page }) => {
  await openDesk(page, 1280, 900);
  const ticket = page.getByTestId('perps-ticket');
  const price = ticket.getByRole('textbox', { name: 'Price', exact: true });
  const size = ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true });
  await price.fill('58400');
  await size.fill('0.012');
  const original = page.url();
  await size.press('Meta+k');
  const input = page.locator('.finder-dialog input[name=global-search]');
  await expect(input).toBeFocused();
  await input.fill('eth');
  await expect(page.locator('.finder-dialog [aria-selected="true"][data-market="ETH-PERP"]')).toBeVisible();
  await input.press('Control+k');
  await expect(page.locator('.finder-actions')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  await expect(size).toBeFocused();
  await expect(size).toHaveValue('0.012');
  await expect(price).toHaveValue('58400');
  await expect(page).toHaveURL(original);
  await expect(page.getByTestId('venue-review')).toHaveCount(0);
});

test('command results follow both desk colour preferences', async ({ page }) => {
  await openDesk(page, 1280, 900);
  await page.keyboard.press('Control+k');
  const portal = page.locator('.finder-portal');
  await expect(portal).toBeVisible();
  for (const up of ['green', 'red']) {
    for (const accessible of ['off', 'on']) {
      const { desk, finder } = await portal.evaluate(
        (el, { up, accessible }) => {
          const root = document.querySelector('.pd[data-summit-surface]');
          document.documentElement.dataset.upColor = up;
          root.dataset.accessibleColours = accessible;
          const read = (node, key) => getComputedStyle(node).getPropertyValue(key).trim();
          return {
            desk: ['--market-up-text', '--market-down-text'].map((key) => read(root, key)),
            finder: ['--app-gain', '--app-down'].map((key) => read(el, key)),
          };
        },
        { up, accessible },
      );
      expect(desk[0]).toBeTruthy();
      expect(desk[1]).toBeTruthy();
      expect(desk[0]).not.toBe(desk[1]);
      expect(finder, `up=${up}, accessible=${accessible}`).toEqual(desk);
    }
  }
});

test('every word in the command window uses the window’s own typefaces', async ({ page }) => {
  await openDesk(page, 1280, 900);
  await page.keyboard.press('Control+k');
  await page.locator('.finder-dialog input[name=global-search]').fill('eth');
  await expect(page.locator('.finder-dialog [data-market="ETH-PERP"]')).toBeVisible();
  const strays = await page.locator('.finder-portal').evaluate((portal) => {
    const own = ['--app-font-ui', '--app-font-mono'].map((key) => getComputedStyle(portal).getPropertyValue(key).split(',')[0].trim());
    return [...portal.querySelectorAll('*')]
      .filter((el) => el.matches('input') || [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()))
      .filter(
        (el) =>
          !own.includes(
            getComputedStyle(el)
              .fontFamily.split(',')[0]
              .trim()
              .replaceAll('"', own[0].includes('"') ? '"' : "'"),
          ),
      )
      .map((el) => `${el.tagName} ${el.className} ${getComputedStyle(el).fontFamily}`);
  });
  expect(strays).toEqual([]);
});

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

test('a buy sheet that cannot load says so and leaves the desk and the order as they were', async ({ page }) => {
  await page.route(/\/VenueTrade-[^/]*\.js$/, (route) => route.abort());
  const { price } = await openBuySheet(page);
  await expect(page.getByText('Search could not open')).toBeVisible();
  await expect(price).toHaveValue('58400');
  await expect(price).toBeFocused();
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

test('a command window that cannot load says so, leaves the desk and the order as they were, and opens on the next try', async ({
  page,
}) => {
  const file = /\/Finder-[^/]*\.js$/;
  await page.route(file, (route) => route.abort());
  await openDesk(page, 1280, 900);
  const price = page.getByTestId('perps-ticket').getByRole('textbox', { name: 'Price', exact: true });
  await price.fill('58400');
  await price.press('Control+k');
  await expect(page.getByText('Search could not open')).toBeVisible();
  await expect(price).toHaveValue('58400');
  await expect(price).toBeFocused();
  await page.unroute(file);
  await price.press('Control+k');
  await expect(page.locator('.finder-dialog input[name="global-search"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(price).toBeFocused();
  await expect(price).toHaveValue('58400');
});
