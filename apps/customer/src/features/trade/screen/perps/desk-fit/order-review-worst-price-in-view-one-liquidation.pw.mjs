import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openTradingDesk } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const QUOTE_LIVES_MS = 60_000;
const PRICE = /\d{1,3}(,\d{3})*(\.\d+)?/;
const look = (key) =>
  key.evaluate((el) => {
    const { backgroundColor, boxShadow, opacity } = getComputedStyle(el);
    return { backgroundColor, boxShadow, opacity };
  });

// Catches: the price an order may fill at drawn below the fold of a 900 px window, a second liquidation estimate for one order on the ticket behind its review, and a confirm key that waits drawn like one that sends; all three are about the drawn page, which no unit test lays out.
test('desk at 1440x900: an order review shows its worst price without a scroll, one liquidation price with the ticket, and a confirm key that waits looks like it', async ({
  page,
}) => {
  const { ticket, size, review, confirm } = await openTradingDesk(page, 1440, 900);
  await ticket.getByRole('button', { name: 'Market', exact: true }).click();
  await size.fill('0.01');
  await page.clock.install({ time: DEMO_NOW });
  await page.clock.pauseAt(DEMO_NOW + 1_000);
  await ticket.getByRole('button', { name: 'Review long' }).click();
  await expect(review.locator('[data-line="worst-price"]')).toBeInViewport({ ratio: 1 });
  await expect(confirm).toBeInViewport({ ratio: 1 });

  const reviewed = (await review.locator('[data-line="liquidation"]').innerText()).match(PRICE)?.[0];
  expect(reviewed).toBeTruthy();
  // The review shows the venue's figure whole and the ticket at the market's price step, so the ticket's must be where the review's starts.
  const onTicket = ticket
    .getByTestId('venue-ticket-summary')
    .locator('[data-slot="key-value-row"]')
    .filter({ hasText: 'Liquidation, est.' });
  const shown = (await onTicket.innerText()).match(PRICE)?.[0];
  expect(shown?.length, 'a price on the ticket').toBeGreaterThan(4);
  const step = 10 ** -(shown.split('.')[1]?.length ?? 0);
  const amount = (text) => Number(text.replaceAll(',', ''));
  expect(Math.abs(amount(shown) - amount(reviewed)), `${shown} on the ticket, ${reviewed} in the review`).toBeLessThan(step);

  await expect(confirm).toBeEnabled();
  const live = await look(confirm);
  // A review reads a fresh price by itself (#16690), so its key waits for as long as the venue gives none.
  await page.route(/\/api\/v1\/venue\/best-prices(\?|$)/, (route) => route.abort());
  await page.clock.runFor(QUOTE_LIVES_MS);
  await expect(confirm).toBeDisabled();
  await expect.poll(() => look(confirm), 'the waiting key').toMatchObject({ boxShadow: 'none', opacity: '1' });
  expect((await look(confirm)).backgroundColor).not.toBe(live.backgroundColor);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/order-review-waits.png` });
});
