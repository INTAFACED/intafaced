import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// On a 390x844 phone (issues 12911, 12942): exactly one Long and Short on every part of the desk. On the chart they are
// the chart's, or with its book open the book's, with its size; on the order ticket its own sides; on the positions and
// the markets a bar at the window's foot. Each brings the ticket up on its side.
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
    // Over the app's dock, never on it (issue 13481), each key half the bar.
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
  // The book's limit key fits beside them without pushing Long or Short out of view.
  for (const id of ['perps-book-long', 'perps-book-short', 'perps-book-long-limit'])
    await expect(page.getByTestId(id), id).toBeInViewport();
  await bringsTicket(page.getByTestId('perps-book-long'), 'Long');
});
