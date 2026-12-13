import { expect } from './journey.mjs';

// The customer header's search, as a person uses it: shared by the journeys that find rooms.

/** Type into the header search and return its open results panel. The bar's field opens the finder, which holds the
 * one search box (intafaced issue 15401), so a closed finder is opened first with that one tap. */
export async function search(page, words) {
  const box = page.getByRole('combobox', { name: 'Search markets', exact: true });
  if (!(await box.isVisible()))
    await page
      .getByRole('button', { name: /^Search( markets and screens)?$/ })
      .filter({ visible: true })
      .click();
  await box.fill(words);
  const panel = page.getByTestId('tb-search-panel');
  await expect(panel).toBeVisible();
  return panel;
}

/** Close the open search with Esc, as a person does before using the page under it (the finder covers the page). */
export async function closeSearch(page) {
  const box = page.getByRole('combobox', { name: 'Search markets', exact: true });
  if (await box.isVisible()) await box.press('Escape');
  await expect(box).toHaveCount(0);
}

/** A header search once its answers are in: Help has answered (it is always offered) and nothing is still loading. */
export async function settledSearch(page, words) {
  const panel = await search(page, words);
  await expect(panel.getByRole('option', { name: 'Open Help', exact: true })).toBeVisible();
  await expect(panel.getByRole('status').filter({ hasText: /^(Searching Help|Finding markets|Looking up the payment)/ })).toHaveCount(0);
  return panel;
}

/** One group of the open search panel ("Screens", "Help", "Your activity"): its heading and the rows under it. The
 * heading may also hold its "All n" key, so only its own words are matched. */
export const searchGroup = (panel, name) => panel.locator(`xpath=.//ul[@role="listbox"]/li[div[normalize-space(text())="${name}"]]`);

/** A room's row under Screens: its title and where it lives ("Pay > Payouts"), as the search shows it. */
export const pageRow = (panel, room) =>
  panel
    .getByRole('option')
    .filter({ has: panel.page().getByText(room.title, { exact: true }) })
    .filter({ hasText: `${room.door} > ${room.title}` });
