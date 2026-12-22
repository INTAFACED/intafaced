import { boxOf, cutIn, openDesk, routeDeskAlerts, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shot = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` }) : undefined;

async function openAlerts(page) {
  const bell = page.getByTestId('perps-alerts-bell');
  if (!(await bell.isVisible())) await page.getByTestId('perps-bar-more').click();
  await bell.click();
}

// Catches: the alerts drawn over the app's bottom menu, the list showing as a second strip under the form, minus and plus one
// over the other, and a block left behind the tab that was tapped; each is right by itself and only a phone's page shows it.
test('desk at 390x844: the alerts list and form stand one at a time over the bottom menu, and the price steps side by side', async ({
  page,
}) => {
  let store;
  await openDesk(page, 390, 844, async () => {
    store = await routeDeskAlerts(page);
  });
  const menu = page.locator('.app-tabbar');
  const list = page.getByTestId('perps-alerts');
  const form = page.getByTestId('perps-alert-dialog');
  const clearOfMenu = async (part, where) => {
    const own = await boxOf(part);
    expect(own.bottom, `${where} over the menu`).toBeLessThanOrEqual((await boxOf(menu)).top);
    expect(own.top, `${where} in the window`).toBeGreaterThanOrEqual(0);
    expect(await cutIn(part), where).toEqual([]);
    const reached = await menu.locator('a').evaluateAll((links) =>
      links.every((link) => {
        const { left, right, top, bottom } = link.getBoundingClientRect();
        return link.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
      }),
    );
    expect(reached, `${where}: every key of the menu can be pressed`).toBe(true);
  };

  await openAlerts(page);
  await page.getByTestId('perps-alerts-new').click();
  await expect(form).toBeVisible();
  await expect(list, 'the list waits behind the form').toBeHidden();
  await clearOfMenu(form, 'the form');
  const [plus, minus] = [
    await boxOf(form.getByRole('button', { name: 'Increase target price' })),
    await boxOf(form.getByRole('button', { name: 'Decrease target price' })),
  ];
  expect(Math.abs(plus.top - minus.top), 'minus and plus on one line').toBeLessThan(1);
  expect(minus.right, 'minus before plus').toBeLessThanOrEqual(plus.left + 1);
  for (const key of [minus, plus]) expect(Math.min(key.width, key.height)).toBeGreaterThanOrEqual(38);
  await shot(page, 'phone-alert-form-390');
  await form.getByRole('textbox', { name: 'Target price' }).fill('61000');
  await form.getByRole('combobox', { name: 'Price watched' }).selectOption('bid');
  const note = form.getByRole('textbox', { name: 'Note' });
  await form.getByRole('combobox', { name: 'Price watched' }).focus();
  await page.keyboard.press('Tab');
  await expect(note).toBeFocused();
  expect((await boxOf(note)).bottom, 'the note in use stands clear of the keys under it').toBeLessThanOrEqual(
    (await boxOf(form.locator('.lo-alert-foot'))).top,
  );
  await page.keyboard.type('Sell half here');
  await shot(page, 'phone-alert-form-foot-390');
  await form.getByTestId('perps-alert-save').click();
  await expect(form).toHaveCount(0);
  await expect(list).toBeVisible();

  const [first] = store.items;
  const copies = Array.from({ length: 12 }, (_, n) => ({
    ...first,
    id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
    targetPrice: String(62_000 + n * 500),
    message: null,
  }));
  store.items.push(...copies);
  store.fire(first.id, '61000.5', new Date(DEMO_NOW - 5 * 60_000).toISOString());
  await page.reload();
  await openAlerts(page);
  await expect(list.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
  await expect(list.getByTestId('perps-alert-fired')).toContainText('At or above 61,000 (best bid 61,000.5)');
  await clearOfMenu(list, 'what fired');
  await shot(page, 'phone-alert-activity-390');
  const manage = list.getByRole('tab', { name: 'Manage' });
  await manage.click();
  await expect(list.getByTestId('perps-alert-row')).toHaveCount(13);
  await manage.hover();
  expect(await sized(manage, 'background-image', 'background-color'), 'nothing behind the tab').toEqual({
    'background-image': 'none',
    'background-color': 'rgba(0, 0, 0, 0)',
  });
  await clearOfMenu(list, 'a long list');
  await shot(page, 'phone-alert-manage-390');
  await expect(list.getByTestId('perps-alert-last-fired')).toContainText('(best bid 61,000.5)');
  await list.getByTestId('perps-alert-last-fired').scrollIntoViewIfNeeded();
  await shot(page, 'phone-alert-manage-fired-390');
});

// Catches: the form opened from the chart's own bell hanging off the window's top, because the desk's bell is folded away.
test('desk at 390x844: the form opened from the chart lies whole in the window, over the bottom menu', async ({ page }) => {
  await openDesk(page, 390, 844, () => routeDeskAlerts(page));
  await page.getByTestId('perps-chart').first().getByRole('button', { name: 'Set an alert at the last price' }).click();
  const form = page.getByTestId('perps-alert-dialog');
  await expect(form).toBeVisible();
  const own = await boxOf(form);
  expect(own.top).toBeGreaterThanOrEqual((await boxOf(page.locator('.pd-room .pd-head').first())).bottom);
  expect(own.bottom).toBeLessThanOrEqual((await boxOf(page.locator('.app-tabbar'))).top);
  expect(await cutIn(form)).toEqual([]);
  await shot(page, 'phone-alert-form-from-chart-390');
});
