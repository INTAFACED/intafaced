import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13367: on a phone with the text at 200% (the page's root text doubled), the size and price boxes kept the row's
// words and both stepper keys beside them and were left 15px wide, so 0.0096 read "6" and 1563.8 read "1".
test('desk at 390x844 with 200% text: the ticket shows the whole size and price typed, no text wider than its box', async ({ page }) => {
  await openDesk(page, 390, 844);
  const root = await page.evaluate(() => {
    const html = document.documentElement;
    html.style.fontSize = `${parseFloat(getComputedStyle(html).fontSize) * 2}px`;
    return getComputedStyle(html).fontSize;
  });
  expect(root).toBe('28px');
  await page.getByTestId('perps-chart-long').click();
  const ticket = page.getByTestId('perps-ticket');
  await expect(ticket).toBeInViewport();

  for (const [id, typed] of [
    ['perps-ticket-size', '0.0096'],
    ['perps-ticket-price', '1563.8'],
  ]) {
    const box = ticket.getByTestId(id);
    await box.scrollIntoViewIfNeeded();
    await box.fill(typed);
    await expect(box).toHaveValue(typed);
    const fit = await box.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(fit.scroll, `${id}: ${typed} wider than its box (${JSON.stringify(fit)})`).toBeLessThanOrEqual(fit.client);
  }
});
