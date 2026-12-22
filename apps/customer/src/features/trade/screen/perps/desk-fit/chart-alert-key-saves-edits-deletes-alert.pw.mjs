import { openDesk, routeDeskAlerts, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const REFUSED = 'Enter a price above zero, such as 100 or 100.5.';

const chartMarket = (page) => page.getByTestId('perps-chart').getByRole('combobox', { name: 'Search markets' }).inputValue();

async function openPanel(page) {
  await page.getByTestId('perps-alerts-bell').click();
  const panel = page.getByRole('dialog', { name: 'Alerts' });
  await expect(panel).toBeVisible();
  return panel;
}

async function closePanel(page) {
  await page.getByTestId('perps-alerts-bell').click();
  await expect(page.getByRole('dialog', { name: 'Alerts' })).toHaveCount(0);
}

async function addFromChart(page) {
  await page.getByTestId('perps-chart').getByRole('button', { name: 'Set an alert at the last price' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add price alert' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function reload(page) {
  await page.reload();
  await expect(page.getByTestId('perps-alerts-bell')).toBeVisible({ timeout: 15_000 });
}

test('desk at 1440x900: an alert from the chart key is saved on its market, edited, deleted and holds after a reload', async ({ page }) => {
  let store;
  await openDesk(page, 1440, 900, async () => {
    store = await routeDeskAlerts(page);
  });
  const symbol = (await chartMarket(page)).trim();
  expect(symbol).toMatch(/-PERP$/);

  const dialog = await addFromChart(page);
  await dialog.getByRole('textbox', { name: 'Target price' }).fill('61000');
  await dialog.getByRole('button', { name: 'Save alert' }).click();
  await expect(dialog).toHaveCount(0);
  expect(store.writes.map((w) => w.proc)).toEqual(['notify.createAlert']);
  expect(store.writes[0].body).toMatchObject({ kind: 'price', market: { kind: 'venue', symbol }, targetPrice: '61000' });
  let panel = await openPanel(page);
  let rows = panel.getByTestId('perps-alert-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(symbol);
  await expect(rows.first()).toContainText('61,000');

  await panel.getByRole('button', { name: `Edit the alert on ${symbol} at 61,000` }).click();
  const edit = page.getByRole('dialog', { name: 'Edit price alert' });
  await expect(edit).toBeVisible();
  await edit.getByRole('textbox', { name: 'Target price' }).fill('62500.5');
  await edit.getByRole('button', { name: 'Save alert' }).click();
  await expect(edit).toHaveCount(0);
  expect(store.writes.at(-1)).toEqual({
    proc: 'notify.updateAlert',
    body: { id: store.items[0].id, targetPrice: '62500.5', condition: 'greater_than' },
  });
  await expect(panel.getByRole('status').filter({ hasText: 'Alert saved.' })).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('62,500.5');
  await expect(rows.first()).not.toContainText('61,000');
  await reload(page);
  panel = await openPanel(page);
  rows = panel.getByTestId('perps-alert-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(symbol);
  await expect(rows.first()).toContainText('62,500.5');

  await panel.getByRole('button', { name: `Delete the alert on ${symbol} at 62,500.5` }).click();
  await expect(panel.getByRole('status').filter({ hasText: 'Alert deleted.' })).toBeVisible();
  await expect(rows).toHaveCount(0);
  expect(store.writes.at(-1)).toMatchObject({ proc: 'notify.deleteAlert' });
  expect(store.items).toEqual([]);
  await reload(page);
  panel = await openPanel(page);
  await expect(panel.getByTestId('perps-alert-row')).toHaveCount(0);
  await expect(panel).toContainText('Pick a price on any market and hear from us when it is reached.');
});

test('desk at 1440x900: a blank or zero alert price is refused in words and saves nothing', async ({ page }) => {
  let store;
  await openDesk(page, 1440, 900, async () => {
    store = await routeDeskAlerts(page);
  });
  const dialog = await addFromChart(page);
  const price = dialog.getByRole('textbox', { name: 'Target price' });
  for (const typed of ['', '0', '0.00']) {
    await price.fill(typed);
    await dialog.getByRole('button', { name: 'Save alert' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(REFUSED);
    await expect(price).toHaveValue(typed);
  }
  expect(store.writes).toEqual([]);
  expect(store.items).toEqual([]);
  await page.keyboard.press('Escape');
  const panel = await openPanel(page);
  await expect(panel.getByTestId('perps-alert-row')).toHaveCount(0);
});

test('desk at 1440x900: a fired alert shows under Activity with its price and time', async ({ page }) => {
  let store;
  await openDesk(page, 1440, 900, async () => {
    store = await routeDeskAlerts(page);
  });
  const symbol = (await chartMarket(page)).trim();
  const dialog = await addFromChart(page);
  await dialog.getByRole('textbox', { name: 'Target price' }).fill('58000.25');
  await dialog.getByRole('button', { name: 'Save alert' }).click();
  await expect(dialog).toHaveCount(0);
  expect(store.items).toHaveLength(1);

  const firedAt = new Date(DEMO_NOW - 5 * 60_000).toISOString();
  store.fire(store.items[0].id, '58000.3', firedAt);
  await reload(page);
  const panel = await openPanel(page);
  await expect(panel.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
  const fired = panel.getByTestId('perps-alert-fired');
  await expect(fired).toHaveCount(1);
  await expect(fired).toContainText(symbol);
  await expect(fired).toContainText('At or below 58,000.25 (mark 58,000.3)');
  await expect(panel.getByTestId('perps-alerts-kept')).toHaveText('Kept for 30 days.');
  const time = fired.locator('time');
  await expect(time).toHaveAttribute('datetime', firedAt);
  const hhmm = new Date(firedAt).toISOString().slice(11, 16);
  await expect(time).toContainText(hhmm);
  await panel.getByRole('tab', { name: 'Manage' }).click();
  await expect(panel.getByTestId('perps-alert-row')).toHaveCount(1);
  await expect(panel.getByTestId('perps-alert-state')).toHaveText('Fired');
  await closePanel(page);
});
