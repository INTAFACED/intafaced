import { useDemoNode, openDesk } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

/** The last trade's price once the venue answers again: TEST, not the recording's, so the desk must have read it anew. */
const NEW_PRICE = '61234.5';

// The venue stops answering while the desk is open (issue 13319). A trader must never take an old price for a live one,
// nor a failed read for no positions: while the venue is silent the desk says so and never shows the held position as an
// empty list or a zero, and once its figures are too old the desk hides them and says why. When the venue answers again,
// the new price and the position come back without a reload, the warnings go, and what was typed in the ticket stays.
test('desk at 1440x900: the venue stops answering, the desk says so and keeps the position; it answers again and the desk recovers without a reload', async ({
  page,
}) => {
  let silent = false;
  let answeredAgain = false;
  await openDesk(page, 1440, 900, async () => {
    // Every venue read but the one status read the desk opened on: refused as the venue's door refuses when the venue
    // is down, or, once it answers again, the recording's answer, with a newer last trade.
    await page.route(/\/api\/v1\/venue\/(?!status(\?|$))/, (route) => {
      const r = route.request();
      if (r.method() !== 'GET') return route.fallback();
      if (silent)
        return route.fulfill({
          status: 503,
          json: { code: 'ExchangeNotAvailable', message: 'TEST: the venue is not answering', intafacedCode: 'trade.venue.venue_down' },
        });
      if (!/\/venue\/trades(\?|$)/.test(r.url()) || !answeredAgain) return route.fallback();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      const [first, ...rest] = answer.json.value;
      return route.fulfill({
        status: answer.status,
        json: { ...answer.json, value: [{ ...first, price: NEW_PRICE, tradeId: `${first.tradeId}-after` }, ...rest] },
      });
    });
  });
  // A marker on the window: a reload would drop it.
  await page.evaluate(() => {
    window.__sameDesk = true;
  });

  const chart = page.getByTestId('perps-chart');
  const last = chart.getByTestId('perps-chart-last');
  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  const row = positions.getByRole('row').filter({ hasText: 'BTC-PERP' }).first();
  await expect(row).toBeVisible();
  const priceBefore = (await last.textContent()).trim();
  expect(priceBefore).toMatch(/^\d[\d,]*(\.\d+)?$/);
  const sizeBefore = (await row.locator('[data-cell="size"]').textContent()).trim();
  expect(Number(sizeBefore.replace(/[^\d.]/g, ''))).toBeGreaterThan(0);

  // An order typed into the ticket, not yet reviewed.
  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('57125');
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.37');

  const down = page.getByTestId('venue-read-problem');
  const warnedBefore = await down.allTextContents();
  expect(warnedBefore.join(' ')).not.toMatch(/is down|hasn’t answered/);

  // The venue stops answering.
  silent = true;
  await expect(positions.getByTestId('venue-read-problem')).toContainText('is down');
  await expect(chart.getByTestId('venue-read-problem').first()).toBeVisible();
  // The position is still the one held: not an empty list, not a zero.
  await expect(row).toBeVisible();
  await expect(row.locator('[data-cell="size"]')).toHaveText(sizeBefore);
  await expect(positions.getByTestId('perps-empty-positions')).toHaveCount(0);
  await expect(positions).not.toContainText(/no (open )?positions?\b/i);

  // Long enough with no answer that the figures on screen are too old to show: the desk hides them and says so, and
  // still never says there is no position.
  await page.clock.setFixedTime(new Date(DEMO_NOW + 120_000));
  await expect(row).toHaveCount(0);
  await expect(positions.getByTestId('venue-read-problem')).toBeVisible();
  await expect(positions.getByTestId('perps-empty-positions')).toHaveCount(0);
  await expect(positions).not.toContainText(/no (open )?positions?\b/i);
  await expect(positions.getByTestId('venue-positions-loading')).toHaveCount(0);
  await expect(last).not.toHaveText(priceBefore);

  // The venue answers again: the new price and the position show without a reload, and the warnings go.
  answeredAgain = true;
  silent = false;
  await expect(last).toHaveText('61,234.5');
  await expect(row).toBeVisible();
  await expect(row.locator('[data-cell="size"]')).toHaveText(sizeBefore);
  // The warnings the outage raised go: the desk shows only what it showed before it (the demo world answers no account
  // summary, a refusal of its own that this outage did not cause).
  await expect.poll(() => down.allTextContents()).toEqual(warnedBefore);
  expect(await page.evaluate(() => window.__sameDesk)).toBe(true);

  // What was typed is still there.
  await expect(ticket.getByRole('textbox', { name: 'Price', exact: true })).toHaveValue('57125');
  await expect(ticket.getByRole('textbox', { name: /^Size/ })).toHaveValue('0.37');
});
