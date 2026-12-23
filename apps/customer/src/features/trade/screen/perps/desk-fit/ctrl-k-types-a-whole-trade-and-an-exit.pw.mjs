import { routeBreakeven, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, picture, venueAnswers } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const chosen = (page) => page.locator('.finder-dialog .finder-results [role=option][aria-selected=true]');
const cutOff = (row) =>
  row.evaluate((one) =>
    [one, ...one.querySelectorAll('*')]
      .filter((part) => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflowX !== 'visible')
      .map((part) => part.className),
  );

// Catches: a whole trade typed in ⌘K that loses its stop or its target on the way through the real window, desk and ticket.
test('a trade typed in one line opens the review with its size, stop and target', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  // The demo account is liquidated near 53,000, so this stop never fires and has no most that it loses.
  await input.fill('long btc risk $200 stop 52000');
  await expect(chosen(page)).toContainText('stop 52,000.00 comes too late: the liquidation is first');
  await expect(chosen(page)).not.toContainText('at most');
  await picture(page, 'late-stop-1440');
  await input.fill('long btc risk $200 stop 57500 target 2r');
  await expect(chosen(page)).toContainText('stop 57,500');
  await expect(chosen(page)).toContainText('at most');
  await picture(page, 'whole-trade-1440');
  expect(await cutOff(chosen(page)), 'nothing in the row is cut off').toEqual([]);
  await input.press('Enter');
  const review = page.getByTestId('venue-review');
  await expect(review.locator('[data-line="stop_loss"]')).toHaveAttribute('data-price', '57500');
  await expect(review.locator('[data-line="stop_loss"]')).toHaveAttribute('data-sent', 'yes');
  await expect(review.locator('[data-line="take_profit"]')).toHaveAttribute('data-sent', 'yes');
  const loses = Number(await review.locator('[data-line="risk-loss"]').getAttribute('data-loss'));
  expect(loses).toBeGreaterThan(190);
  expect(loses).toBeLessThanOrEqual(200);
  await picture(page, 'whole-trade-review-1440');
  expect(sent).toEqual([]);
});

// Catches: the Enter after a typed trade closing its review where the person believes it was sent, or an Enter held down sending an order nobody read.
for (const [width, height] of [
  [1710, 1107],
  [5120, 1440],
])
  test(`at ${width}x${height} Enter once more in the review sends the trade, and a held Enter sends nothing`, async ({ page }) => {
    const asked = [];
    const { input } = await openWindow(page, {
      width,
      height,
      answers: async (on) => {
        await venueAnswers(on);
        await on.route(/\/api\/v1\/venue\/builder-fee-approval(\?|$)/, (route) => {
          const { status, json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
          return route.fulfill({ status, json: { ...json, value: '10' } });
        });
        await on.route(/\/api\/v1\/venue\/prepare(\?|$)/, (route) => {
          asked.push(route.request().postDataJSON().intent);
          return route.fulfill({ status: 409, json: { code: 'venue.unavailable', message: 'TEST' } });
        });
      },
    });
    await input.fill('long btc risk $200 stop 57500');
    await expect(chosen(page)).toContainText('stop 57,500');
    await page.keyboard.down('Enter');
    const review = page.getByTestId('venue-review');
    await expect(review).toBeFocused();
    const drawn = await review.evaluate((one) => [getComputedStyle(one).outlineStyle, getComputedStyle(one).boxShadow]);
    expect(drawn, 'no box is drawn round the review').toEqual(['none', 'none']);
    await picture(page, `typed-review-${width}`);
    const send = review.getByRole('button', { name: 'Add to long', exact: true });
    const keepsHolding = async () => {
      await page.keyboard.down('Enter');
      return send.evaluate((one) => one === document.activeElement);
    };
    await expect.poll(keepsHolding, { intervals: [30] }).toBe(true);
    for (let i = 0; i < 30; i += 1) await keepsHolding();
    await page.keyboard.up('Enter');
    await expect(send).toBeFocused();
    await expect(send).toBeInViewport({ ratio: 1 });
    await picture(page, `typed-review-ready-${width}`);
    expect(asked).toEqual([]);
    await page.keyboard.press('Enter');
    await expect.poll(() => asked.length).toBe(1);
    expect(asked[0]).toMatchObject({ kind: 'place_order', symbol: 'BTC-PERP', side: 'buy', reduceOnly: false });
  });

// Catches: “half off” closing half with the stop left where it was, or either of them sent before the one review that shows both.
test('"btc half off, stop to entry" opens one review with the new stop and the part that closes', async ({ page }) => {
  const { input, sent } = await openWindow(page, {
    answers: async (on) => {
      await venueAnswers(on);
      await routeBreakeven(on, {
        entryPrice: '57638.2',
        openingFees: '7.9253',
        exactPrice: '57701.6345',
        triggerPrice: '57702',
        replaces: [],
      });
      await on.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
        const { status, json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
        return route.fulfill({ status, json: { ...json, tradesSignedBy: 'owner_wallet', closeSlippageBps: 50 } });
      });
    },
  });
  await input.fill('btc half off, stop to entry');
  await expect(chosen(page)).toContainText('BTC');
  await picture(page, 'half-off-1440');
  expect(await cutOff(chosen(page)), 'nothing in the row is cut off').toEqual([]);
  await input.press('Enter');
  const review = page.getByTestId('breakeven-review');
  await expect(review.locator('[data-line="to"]')).toHaveAttribute('data-value', '57702');
  await expect(review.locator('[data-line="closes"]')).toHaveAttribute('data-value', '0.125');
  await expect(review.locator('[data-line="closes"]')).toContainText('never worse than 58,49');
  await expect(review.locator('[data-line="left"]')).toHaveAttribute('data-value', '0.125');
  await picture(page, 'half-off-review-1440');
  expect(sent).toEqual([]);
});
