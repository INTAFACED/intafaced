import { cutIn, openDesk, routeDeskAlerts, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shot = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` }) : undefined;
const DAY = 86_400_000;
const thousands = (price) => price.replace(/^\d+/, (whole) => Number(whole).toLocaleString('en-US'));

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
]) {
  test(`desk at ${width}x${height}: a price clicked on the chart becomes an alert, and its line is carried to a new price`, async ({
    page,
  }) => {
    let store;
    await openDesk(page, width, height, async () => {
      store = await routeDeskAlerts(page);
    });
    const plot = page.getByTestId('perps-chart').first().getByTestId('pc-host');
    await expect(plot.locator('canvas').first()).toBeVisible();
    const box = await plot.boundingBox();
    const [x, y] = [box.x + box.width * 0.4, box.y + box.height * 0.3];
    await page.mouse.move(x, y, { steps: 4 });
    const bell = page.getByTestId('perps-alert-at-pointer').first();
    await expect(bell).toBeVisible();
    const spot = await bell.boundingBox();
    expect(Math.abs(spot.y + spot.height / 2 - y), 'the bell sits at the pointer').toBeLessThan(4);
    expect(spot.x + spot.width, 'the bell stays on the plot').toBeLessThan(box.x + box.width);
    await shot(page, `alert-pointer-bell-${width}`);
    await page.mouse.move(spot.x + spot.width / 2, y, { steps: 8 });
    await bell.click();

    const dialog = page.getByRole('dialog', { name: 'Add price alert' });
    await expect(dialog).toBeVisible();
    const form = await dialog.boundingBox();
    const beside = Math.max(spot.x - (form.x + form.width), form.x - (spot.x + spot.width));
    expect(beside, `the form stands beside the key that opened it: ${JSON.stringify({ spot, form })}`).toBeGreaterThanOrEqual(0);
    expect(beside).toBeLessThanOrEqual(12);
    expect(form.y, 'and level with it').toBeLessThan(spot.y + spot.height);
    expect(form.y + form.height).toBeGreaterThan(spot.y);
    const price = await dialog.getByRole('textbox', { name: 'Target price' }).inputValue();
    expect(price).toMatch(/^\d+(\.\d+)?$/);
    await dialog.getByRole('combobox', { name: 'Until' }).selectOption('30');
    await dialog.getByRole('textbox', { name: 'Note' }).fill('Sell half here');
    await expect(dialog.getByRole('combobox', { name: 'Trigger' })).toHaveValue('greater_than');
    const repeat = dialog.getByRole('combobox', { name: 'Repeat' });
    await dialog.getByRole('heading', { name: 'Add price alert' }).hover();
    expect((await sized(repeat, 'background-image'))['background-image'], 'one arrow').toBe('none');
    await repeat.hover();
    const pointed = await sized(repeat, 'background-image', 'background-size');
    expect(pointed['background-image'], 'the select reacts to the pointer').toContain('linear-gradient');
    expect(pointed['background-size'], 'and all of it does').toBe('auto');
    const save = dialog.getByRole('button', { name: 'Save alert' });
    const [words, key] = await save.evaluate((el) => {
      const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const light = (colour) => {
        paint.fillStyle = colour;
        paint.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map((one) =>
          one / 255 <= 0.03928 ? one / 255 / 12.92 : ((one / 255 + 0.055) / 1.055) ** 2.4,
        );
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const { color, backgroundColor } = getComputedStyle(el);
      return [light(color), light(backgroundColor)];
    });
    expect((Math.max(words, key) + 0.05) / (Math.min(words, key) + 0.05), 'Save can be read').toBeGreaterThan(4.5);
    await shot(page, `alert-form-${width}`);
    await save.click();
    await expect(dialog).toHaveCount(0);
    expect(store.writes).toHaveLength(1);
    expect(store.writes[0].body).toMatchObject({ targetPrice: price, message: 'Sell half here' });
    expect(Date.parse(store.writes[0].body.expiresAt) - DEMO_NOW).toBeGreaterThan(29 * DAY);

    const label = page.getByTestId('chart-alert-line').first();
    await expect(label).toHaveAttribute('data-price', price);
    await expect(label).toContainText(thousands(price));
    const at = await label.boundingBox();
    const line = at.y + at.height / 2;
    await page.mouse.move(x, line, { steps: 3 });
    await expect(page.locator('[data-alert-line]')).toHaveCount(1);
    await page.mouse.down();
    await page.mouse.move(x, line + 60, { steps: 6 });
    await expect(label).not.toContainText(thousands(price));
    await expect(bell, 'the bell steps aside while a line is carried').toBeHidden();
    await shot(page, `alert-line-carried-${width}`);
    await page.mouse.up();
    await expect.poll(() => store.writes.length).toBe(2);
    const { proc, body } = store.writes[1];
    expect(proc).toBe('notify.updateAlert');
    expect(Number(body.targetPrice)).toBeLessThan(Number(price));
    await expect(label).toContainText(thousands(body.targetPrice));

    await label.click();
    await expect(page.getByRole('dialog', { name: 'Edit price alert' })).toBeVisible();
    expect(store.writes, 'a press on the label moves nothing').toHaveLength(2);
  });
}

test('desk at 1440x900: the bell counts what fired unseen, and Manage pauses, turns on again and copies', async ({ page }) => {
  let store;
  await openDesk(page, 1440, 900, async () => {
    store = await routeDeskAlerts(page);
  });
  const add = async (price, note) => {
    await page.getByTestId('perps-chart').first().getByRole('button', { name: 'Set an alert at the last price' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add price alert' });
    await dialog.getByRole('textbox', { name: 'Target price' }).fill(price);
    await dialog.getByRole('textbox', { name: 'Note' }).fill(note);
    await dialog.getByRole('button', { name: 'Save alert' }).click();
    await expect(dialog).toHaveCount(0);
  };
  await add('61000', 'Sell half');
  await add('58000', 'Buy back');
  await add('57000', '');
  store.fire(store.items.find((one) => one.targetPrice === '58000').id, '57999.5', new Date(Date.now() + 60_000).toISOString());
  await page.reload();
  const bell = page.getByTestId('perps-alerts-bell');
  await expect(page.getByTestId('perps-alerts-unseen')).toHaveText('1');
  await expect(bell).toHaveAccessibleName('Alerts. 1 has fired since you last looked');
  await shot(page, 'alert-bell-1440');
  await bell.click();
  const panel = page.getByRole('dialog', { name: 'Alerts' });
  await expect(page.getByTestId('perps-alerts-unseen')).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Manage' }).click();
  await panel.getByRole('button', { name: /^Pause the alert on .* at 57,000$/ }).click();
  await expect(panel.getByTestId('perps-alert-state')).toHaveText(['On', 'Paused', 'Fired']);
  await shot(page, 'alert-manage-1440');
  const clipped = await panel.evaluate((el) => {
    const { left, right } = el.getBoundingClientRect();
    return [...el.querySelectorAll('button, .pda-row-rule > *, .pda-state, .pda-ways')]
      .filter((one) => {
        const box = one.getBoundingClientRect();
        return box.width > 0 && (box.left < left - 0.5 || box.right > right + 0.5);
      })
      .map((one) => one.textContent || one.getAttribute('aria-label'));
  });
  expect(clipped, 'parts cut off by the panel').toEqual([]);
  await panel.getByRole('button', { name: /^Turn the alert on .* at 58,000 back on$/ }).click();
  await expect(panel.getByTestId('perps-alert-state')).toHaveText(['On', 'On', 'Paused']);
  await panel.getByRole('button', { name: /^Copy the alert on .* at 61,000$/ }).click();
  const copy = page.getByRole('dialog', { name: 'Add price alert' });
  await expect(copy.getByRole('textbox', { name: 'Note' })).toHaveValue('Sell half');
  await expect(copy.getByRole('textbox', { name: 'Target price' })).toHaveValue('61000');
});

test('desk at 390x844: an alert takes an end, a note and the price it watches, and Manage shows them with its state', async ({ page }) => {
  let store;
  await openDesk(page, 390, 844, async () => {
    store = await routeDeskAlerts(page);
  });
  const bell = page.getByTestId('perps-alerts-bell');
  const openAlerts = async () => {
    if (!(await bell.isVisible())) await page.getByTestId('perps-bar-more').click();
    await bell.click();
  };
  await openAlerts();
  const panel = page.getByRole('dialog', { name: 'Alerts' });
  await page.getByTestId('perps-alerts-new').click();
  const dialog = page.getByRole('dialog', { name: 'Add price alert' });
  await dialog.getByRole('textbox', { name: 'Target price' }).fill('61000');
  await dialog.getByRole('combobox', { name: 'Until' }).selectOption('30');
  await dialog.getByRole('combobox', { name: 'Price watched' }).selectOption('bid');
  await dialog.getByRole('textbox', { name: 'Note' }).fill('Sell half here');
  expect(await cutIn(dialog)).toEqual([]);
  await shot(page, 'alert-form-390');
  await dialog.getByRole('button', { name: 'Save alert' }).click();
  await expect(dialog).toHaveCount(0);
  expect(store.writes[0].body).toMatchObject({ targetPrice: '61000', source: 'bid', message: 'Sell half here' });
  const row = panel.getByTestId('perps-alert-row');
  await expect(row.getByTestId('perps-alert-state')).toHaveText('On');
  await expect(row.getByTestId('perps-alert-note')).toHaveText('Sell half here');
  await expect(row.getByTestId('perps-alert-when')).toHaveText(/^Until .+ · Changed /);
  await expect(row).toContainText('by the bid price');
  store.fire(store.items[0].id, '61000.5', new Date(DEMO_NOW).toISOString());
  await page.reload();
  await openAlerts();
  await panel.getByRole('tab', { name: 'Manage' }).click();
  await expect(row.getByTestId('perps-alert-state')).toHaveText('Fired');
  await expect(row.getByTestId('perps-alert-last-fired')).toContainText('(best bid 61,000.5)');
  await shot(page, 'alert-manage-390');
  await row.getByRole('button', { name: /back on$/ }).click();
  await expect(row.getByTestId('perps-alert-state')).toHaveText('On');
});
