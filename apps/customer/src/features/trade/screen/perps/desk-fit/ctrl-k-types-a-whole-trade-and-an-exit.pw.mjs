import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, picture, venueAnswers } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const chosen = (page) => page.locator('.finder-dialog .finder-results [role=option][aria-selected=true]');

// Catches: a whole trade typed in ⌘K that loses its stop or its target on the way through the real window, desk and ticket.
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
