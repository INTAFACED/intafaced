import { expect } from './journey.mjs';

// The customer header's search and the layout choice, as a person uses them: shared by the journeys that find rooms.

/** Type into the header search and return its open results panel. */
export async function search(page, words) {
  const box = page.getByRole('combobox', { name: 'Search markets', exact: true });
  await box.fill(words);
  const panel = page.getByTestId('tb-search-panel');
  await expect(panel).toBeVisible();
  return panel;
}

/** A header search once its answers are in: Help has answered (it is always offered) and nothing is still loading. */
export async function settledSearch(page, words) {
  const panel = await search(page, words);
  await expect(panel.getByRole('option', { name: 'Open Help', exact: true })).toBeVisible();
  await expect(panel.getByRole('status').filter({ hasText: /^(Searching Help|Finding markets|Looking up the payment)/ })).toHaveCount(0);
  return panel;
}

/** One group of the open search panel ("Pages", "Help", "Payments"): its heading and the rows under it. */
export const searchGroup = (panel, name) => panel.locator(`xpath=.//ul[@role="listbox"]/li[div[normalize-space()="${name}"]]`);

/** A room's row under Pages: its title and where it lives ("Pay > Payouts"), as the search shows it. */
export const pageRow = (panel, room) =>
  panel
    .getByRole('option')
    .filter({ has: panel.page().getByText(room.title, { exact: true }) })
    .filter({ hasText: `${room.door} > ${room.title}` });

/** Pick Simple or Pro in Settings (a choice kept on this device), then go Home. */
export async function chooseLayout(page, mode) {
  await page.goto('/view');
  const option = page.getByRole('group', { name: 'Default view', exact: true }).getByRole('button', { name: mode, exact: true });
  await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/home');
}
