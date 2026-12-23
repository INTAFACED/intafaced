import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, picture, venueAnswers } from '../testing/command-window.test-util.mjs';
import { routeSessionVenue } from '../testing/session-venue.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const approvesTheFee = (page) =>
  page.route(/\/api\/v1\/venue\/builder-fee-approval(\?|$)/, (route) => {
    const { status, json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    return route.fulfill({ status, json: { ...json, value: '10' } });
  });
const chosen = (page) => page.locator('.finder-dialog .finder-results [role=option][aria-selected=true]');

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
        await approvesTheFee(on);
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

// Catches: a review that was closed opening again by itself once the fees are read again, with the keyboard on its send button, or a review
// that comes up while somebody types and takes their space bar for a yes.
test('a closed review stays closed, and typing never answers one that comes up', async ({ page }) => {
  const asked = [];
  let feesRead = 0;
  let now = DEMO_NOW;
  const { input } = await openWindow(page, {
    width: 1710,
    height: 1107,
    answers: async (on) => {
      await venueAnswers(on, () => now);
      await on.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
        const { status, json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
        const own = { makerFeeBps: { known: false }, takerFeeBps: { known: false } };
        const feeTerms = { known: true, value: { feeTimes: '1', rebateTimes: '1' } };
        const value = json.value.map((market) => ({ ...market, ...own, feeTerms, triggerSources: ['mark'] }));
        return route.fulfill({ status, json: { ...json, value } });
      });
      await on.route(/\/api\/v1\/venue\/fee-tier(\?|$)/, (route) => {
        const { status, json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
        feesRead += 1;
        return route.fulfill({ status, json });
      });
      await approvesTheFee(on);
      await on.route(/\/api\/v1\/venue\/prepare(\?|$)/, (route) => {
        asked.push(route.request().postDataJSON().intent);
        return route.fulfill({ status: 409, json: { code: 'venue.unavailable', message: 'TEST' } });
      });
    },
  });
  const review = page.getByTestId('venue-review');
  await input.fill('long btc risk $200 stop 57500');
  await expect(chosen(page)).toContainText('stop 57,500');
  await page.keyboard.press('Enter');
  await page.keyboard.type('what is the price of bitcoin today', { delay: 70 });
  await expect(review).toBeVisible();
  await expect(review.getByRole('button', { name: 'Add to long', exact: true })).toBeFocused();
  expect(asked).toEqual([]);
  await review.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(review).toBeHidden();
  const before = feesRead;
  now += 60_000;
  await page.clock.setFixedTime(new Date(now));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  // The second time is seconds after the first, which is long enough for a review to come up.
  await expect.poll(() => feesRead).toBeGreaterThan(before + 1);
  await expect(review).toBeHidden();
  await picture(page, 'closed-review-1710');
  expect(asked).toEqual([]);
});

// Catches: after a reload, the second Enter closing the box that asks for the trading session, so that the line has to be typed again.
test('Enter in the box for the trading session starts it, and the typed line goes on to its review', async ({ page }) => {
  let world;
  let now = DEMO_NOW;
  const { input } = await openWindow(page, {
    width: 1710,
    height: 1107,
    answers: async (on) => {
      await venueAnswers(on, () => now);
      await approvesTheFee(on);
      world = await routeSessionVenue(on);
    },
  });
  await input.fill('long btc risk $200 stop 57500');
  await expect(chosen(page)).toContainText('stop 57,500');
  await page.keyboard.press('Enter');
  const box = page.getByRole('dialog', { name: 'Let the desk place your orders', exact: true });
  await expect(box.getByRole('button', { name: 'Start trading session', exact: true })).toBeFocused();
  await picture(page, 'typed-session-1710');
  await page.keyboard.press('Enter');
  await page
    .getByRole('dialog', { name: 'Check before you sign', exact: true })
    .getByRole('button', { name: 'Continue in wallet', exact: true })
    .click();
  // The approval took longer than the price of the review lasts, so the review reads a new one first.
  now += 20_000;
  await page.clock.setFixedTime(new Date(now));
  await expect(page.getByTestId('venue-review').getByRole('button', { name: 'Add to long', exact: true })).toBeFocused();
  expect(world.intents).toEqual([]);
  await page.keyboard.press('Enter');
  await expect.poll(() => world.intents.length).toBe(1);
  expect(world.intents[0]).toMatchObject({ kind: 'place_order', symbol: 'BTC-PERP', side: 'buy', reduceOnly: false });
});

// Catches: Enter closing the position where the orders were meant, and a typed close that stands still after a reload without a word.
test('Enter on a line that can mean two things opens nothing, and a typed close starts the session it needs and goes on', async ({
  page,
}) => {
  let world;
  let now = DEMO_NOW;
  const { input } = await openWindow(page, {
    width: 1710,
    height: 1107,
    answers: async (on) => {
      await venueAnswers(on, () => now);
      world = await routeSessionVenue(on);
    },
  });
  const review = page.getByTestId('venue-close-review');
  await input.fill('close btc orders');
  await expect(page.locator('.finder-dialog')).toContainText('Your orders, or your position?');
  await expect(chosen(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await picture(page, 'typed-orders-or-position-1710');
  await expect(input).toBeFocused();
  await expect(review).toBeHidden();
  await input.fill('close btc');
  await expect(chosen(page)).toContainText('BTC');
  await page.keyboard.press('Enter');
  await expect(review.getByRole('button', { name: 'Start trading session', exact: true })).toBeFocused();
  await picture(page, 'typed-close-session-1710');
  await page.keyboard.press('Enter');
  await page
    .getByRole('dialog', { name: 'Check before you sign', exact: true })
    .getByRole('button', { name: 'Continue in wallet', exact: true })
    .click();
  now += 20_000;
  await page.clock.setFixedTime(new Date(now));
  await expect(review.getByRole('button', { name: 'Confirm close', exact: true })).toBeFocused();
  await picture(page, 'typed-close-ready-1710');
  expect(world.intents).toEqual([]);
  await page.keyboard.press('Enter');
  await expect.poll(() => world.intents.length).toBe(1);
  expect(world.intents[0]).toMatchObject({ kind: 'place_order', symbol: 'BTC-PERP', side: 'sell', reduceOnly: true });
});
