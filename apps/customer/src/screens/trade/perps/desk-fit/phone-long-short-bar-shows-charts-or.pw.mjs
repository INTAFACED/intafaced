import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// On a 390x844 phone (issue 12911): one Long and one Short. The book starts closed there (issue 12846), so they are the
// chart's; with the book open they are the book's, with its size. No bar is pinned over the page's foot. The one pair
// works: Long brings the ticket up on the long side.
test('desk at 390x844: one Long and Short bar shows, the chart’s or with the book open the book’s, and each brings the ticket up', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  const bars = () =>
    page.evaluate(() =>
      ['perps-chart-long', 'perps-chart-short', 'perps-book-long', 'perps-book-short', 'venue-phone-bar'].filter((id) => {
        const r = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
        return r && r.width > 0 && r.height > 0;
      }),
    );
  const ticket = page.getByTestId('perps-ticket');
  const bringsTicket = async (id) => {
    await page.getByTestId(id).click();
    await expect(ticket).toBeInViewport();
    await expect(ticket.getByRole('button', { name: /^Review long/ })).toBeVisible();
  };
  await expect.poll(bars).toEqual(['perps-chart-long', 'perps-chart-short']);
  await bringsTicket('perps-chart-long');
  await page.getByRole('button', { name: 'Close order ticket' }).click();
  await page.getByTestId('venue-book-tape-toggle').click();
  await expect.poll(bars).toEqual(['perps-book-long', 'perps-book-short']);
  await bringsTicket('perps-book-long');
});
