import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const look = (control) =>
  control.evaluate((el) => {
    const s = getComputedStyle(el);
    return { fill: s.backgroundColor, layer: s.backgroundImage, text: s.color };
  });

const kitLayer = (control) =>
  control.evaluate((el) => {
    const probe = document.createElement('i');
    probe.style.backgroundImage = 'var(--pd-over)';
    el.parentElement.append(probe);
    const value = getComputedStyle(probe).backgroundImage;
    probe.remove();
    return value;
  });

async function takesKitHover(page, control) {
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await expect(control).toBeVisible();
  await page.mouse.move(1, 1);
  const rest = await look(control);
  expect(rest.layer, 'no layer at rest').toBe('none');
  await control.hover();
  const over = await look(control);
  const layer = await kitLayer(control);
  expect(layer).toMatch(/^linear-gradient\(/);
  expect(over).toEqual({ fill: rest.fill, layer, text: rest.text });
  await page.mouse.move(1, 1);
  expect((await look(control)).layer, 'the layer leaves with the pointer').toBe('none');
}

const shown = (page, selector) => page.locator(selector).locator('visible=true').first();

test('desk at 1710x985: the watchlist title dims its words under the pointer, with no layer', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const title = shown(page, '.watchlist-title');
  const rest = await look(title);
  await title.hover();
  const over = await look(title);
  expect(over.layer).toBe('none');
  expect(over.text).not.toBe(rest.text);
});

test('desk at 1710x985: the chart Buy and Sell take the kit hover layer (issue 14437)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await takesKitHover(page, shown(page, '.buy-btn'));
  await takesKitHover(page, shown(page, '.short-btn'));
});

test('desk at 1710x985: the Options layout chart Buy and Sell take the kit hover layer (issue 14437)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await page.getByTestId('perps-layout-add').first().click();
  await page.getByTestId('perps-preset-options').first().click();
  await expect(page.getByTestId('perps-option-chain').first()).toBeVisible();
  await takesKitHover(page, shown(page, '.buy-btn'));
  await takesKitHover(page, shown(page, '.short-btn'));
});

test('desk at 1710x985: Toggle indicators info takes the kit hover layer (issue 14437)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await takesKitHover(page, shown(page, '[data-testid=perps-chart-volume-fold]'));
});

test('desk at 1710x985: the book’s tick size takes the kit hover layer, and its last price is underlined with its words as at rest', async ({
  page,
}) => {
  await openDesk(page, 1710, 985);
  await page.getByTestId('venue-book-tape-toggle').click();
  const book = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  await takesKitHover(page, book.getByTestId('perps-book-group'));
  const last = book.getByTestId('perps-book-last');
  const rest = await look(last);
  await last.hover();
  expect((await look(last)).text).toBe(rest.text);
  await expect(last).toHaveCSS('text-decoration-line', 'underline');
});
