import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 390x844: one Long and Short shows on each part of the desk, and each brings the ticket up', async ({ page }) => {
  await openDesk(page, 390, 844);
  const pairs = () =>
    page.evaluate(() =>
      ['perps-chart-long', 'perps-chart-short', 'perps-book-long', 'perps-book-short', 'venue-phone-bar'].filter((id) => {
        const r = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
        return r && r.width > 0 && r.height > 0;
      }),
    );
  const ticket = page.getByTestId('perps-ticket');
  const tabs = page.getByTestId('perps-phone-tabs');
  const bringsTicket = async (key, side) => {
    await key.click();
    await expect(tabs.getByRole('button', { name: 'Order', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(ticket).toBeInViewport();
    await expect(ticket.locator('[data-lit-part="sides"] button[aria-pressed="true"]')).toHaveText(side);
  };

  await expect.poll(pairs).toEqual(['perps-chart-long', 'perps-chart-short']);
  await bringsTicket(page.getByTestId('perps-chart-long'), 'Long');
  await expect(ticket.getByRole('button', { name: /^Review long/ })).toBeVisible();
  expect(await pairs(), 'the ticket’s own sides only').toEqual([]);
  await expect(ticket.locator('[data-lit-part="sides"]')).toBeVisible();

  for (const part of ['Positions', 'Markets']) {
    await showPart(page, part);
    await expect.poll(pairs, part).toEqual(['venue-phone-bar']);
    await expect(page.getByTestId('venue-phone-bar')).toBeInViewport({ ratio: 1 });
    const bar = await page.getByTestId('venue-phone-bar').boundingBox();
    const dock = await page.locator('.mobile-doors').boundingBox();
    expect(bar.y + bar.height, part).toBeLessThanOrEqual(dock.y);
    const long = await page.getByTestId('venue-phone-bar').getByRole('button', { name: 'Long', exact: true }).boundingBox();
    expect(long.width, part).toBeGreaterThan(bar.width * 0.45);
  }
  await bringsTicket(page.getByTestId('venue-phone-bar').getByRole('button', { name: 'Short', exact: true }), 'Short');

  await showPart(page, 'Chart');
  await page.getByTestId('venue-book-tape-toggle').click();
  await expect.poll(pairs).toEqual(['perps-book-long', 'perps-book-short']);
  // The Chart part scrolls in its own box above the dock (issue 14955): each key is brought out, then lies whole in the
  // window and takes a press at its middle, never the dock's (on the base they rested under the dock at 770 to 837 px).
  for (const id of ['perps-book-long', 'perps-book-short', 'perps-book-long-limit']) {
    const key = page.getByTestId(id);
    await key.scrollIntoViewIfNeeded();
    await expect(key, id).toBeInViewport({ ratio: 1 });
    const lands = await key.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    });
    expect(lands, id).toBe(true);
  }
  await bringsTicket(page.getByTestId('perps-book-long'), 'Long');
});
