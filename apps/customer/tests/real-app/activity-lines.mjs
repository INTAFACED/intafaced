import { expect } from './journey.mjs';
import { connectWhenAsked } from './dex.mjs';

export const activityList = (page) => page.getByTestId('money-card');
export const activityRows = (page) => activityList(page).locator('tbody tr[data-testid="money-act"]');

/**
 * Loads Activity for somebody whose wallet is connected, and waits until every account is read. At that moment the note
 * above the list goes and everything under it moves up, so a press on "More" that is still down misses it (#17351).
 */
export async function openActivity(page, href = '/money/activity') {
  await page.goto(href);
  await expect(activityList(page)).toHaveAttribute('data-read', 'all', { timeout: 30_000 });
}

export async function openActivityFilters(page) {
  await page
    .getByRole('button', { name: /^(More|Filters)$/ })
    .filter({ visible: true })
    .click({ delay: 600 });
  const sheet = page.getByRole('dialog', { name: 'Filters', exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
}

export async function showActivity(page) {
  await page
    .getByRole('dialog', { name: 'Filters', exact: true })
    .getByRole('button', { name: /^Show \d+\+? results?$/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Filters', exact: true })).toHaveCount(0);
}

export async function openAccountLines(page, { connect = true } = {}) {
  await openActivity(page);
  const more = page.getByRole('button', { name: /^(More|Filters)$/ }).filter({ visible: true });
  const nothingYet = page.getByRole('link', { name: /^Trading account/ });
  await expect(more.or(nothingYet).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('money-reading')).toHaveCount(0, { timeout: 30_000 });
  if (await nothingYet.isVisible()) await nothingYet.click();
  else {
    const sheet = await openActivityFilters(page);
    await sheet.getByRole('link', { name: /^Where these lines come from/ }).click();
  }
  const list = page.getByTestId('activity-by-source');
  await expect(list).toBeVisible({ timeout: 30_000 });
  if (connect) await connectWhenAsked(page, page.getByTestId('venue-wallet-address'));
  return list;
}

export async function openTradeLines(page, href) {
  // PROOF ONLY for #17351, never merged: the trades are read only once "More" is pressed down, or after 4 s.
  let pressed;
  const press = new Promise((resolve) => (pressed = resolve));
  await page.exposeFunction('__pressedMore', () => pressed());
  await page.addInitScript(() => {
    const isMore = (e) => e.target.closest?.('button')?.textContent.trim() === 'More';
    window.addEventListener('pointerdown', (e) => isMore(e) && window.__pressedMore(), true);
    for (const type of ['pointerdown', 'click'])
      window.addEventListener(type, (e) => console.log(`PRESS ${type} on ${isMore(e) ? 'More' : e.target.tagName}`), true);
  });
  page.on('console', (line) => line.text().startsWith('PRESS') && console.log(line.text()));
  await page.route(/\/fills(\?|$)/, async (route) => {
    await Promise.race([press, new Promise((resolve) => setTimeout(resolve, 4_000))]);
    await route.continue();
  });
  await openActivity(page, href);
  const sheet = await openActivityFilters(page);
  await sheet.getByRole('link', { name: /^Trade history/ }).click();
  await expect(page).toHaveURL(/[?&]view=trades/);
}

export const taxPlaces = (page) =>
  activityList(page)
    .locator('tbody tr')
    .evaluateAll((trs) => {
      let effect = null;
      return trs.flatMap((tr) => {
        if (tr.getAttribute('data-testid') === 'money-tax-group') effect = tr.getAttribute('data-effect');
        if (tr.getAttribute('data-testid') !== 'money-act') return [];
        const amount = tr.querySelector('[data-testid="money-act__amount"]')?.textContent ?? '';
        return [{ kind: tr.getAttribute('data-kind'), out: amount.startsWith('−'), effect }];
      });
    });
