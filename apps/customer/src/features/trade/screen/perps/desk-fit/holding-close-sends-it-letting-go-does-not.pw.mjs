import { openDesk, publishLiveFigures, routeOwnerSignedReview, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { busyPositions, routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { routeSessionVenue, sessionWorld } from '../testing/session-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
const FEES = /\/api\/v1\/venue\/preview(\?|$)/;

/** Lets the answers of one address through, or keeps them back until it is opened again. */
async function gate(page, address) {
  let open = Promise.resolve();
  let release = () => {};
  await page.route(address, async (route) => {
    await open;
    return route.fallback();
  });
  return {
    shut: () => void (open = new Promise((resolve) => (release = resolve))),
    open: () => release(),
  };
}

/** The keys and fields that these words lie over, by name. */
const covers = async (words, keys) => {
  const over = await words.boundingBox();
  const all = await keys.evaluateAll((every) =>
    every.map((one) => [one.textContent || one.getAttribute('aria-label'), one.getBoundingClientRect().toJSON()]),
  );
  return all
    .filter(([, box]) => over.x < box.right && box.left < over.x + over.width && over.y < box.bottom && box.top < over.y + over.height)
    .map(([name]) => name);
};

/** The desk with a trading session started, and the key that closes half of the BTC position. */
async function readyToHold(page, width, height) {
  let world;
  await openDesk(page, width, height, async () => {
    await publishLiveFigures(page);
    await routeBusyAccount(page);
    await routeOwnerSignedReview(page);
    world = await routeSessionVenue(page, { ...sessionWorld(), lost: 0 }, { closeSlippageBps: 50 });
  });
  if (width < 600) await showPart(page, 'Positions');
  const close = page.locator('tr[data-symbol="BTC-PERP"]').getByTestId('venue-close');
  const review = page.getByTestId('venue-close-review');
  await close.locator('input').fill('50');
  const half = close.getByRole('button', { name: 'Close 50%', exact: true });
  await half.click();
  await review.getByRole('button', { name: 'Start trading session', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Check before you sign', exact: true })
    .getByRole('button', { name: 'Continue in wallet', exact: true })
    .click();
  await expect(review.getByTestId('venue-session-ready')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);
  return { world, close, review, half };
}

// Catches: a hold that a real mouse cannot make or cannot take back, a row that moves away under it, a hint over the key that ends it, and a worst price said below the panel's edge.
test('holding Close 50% with the mouse sends one order that can only reduce, and every way to back out sends nothing', async ({ page }) => {
  test.setTimeout(90_000);
  const { world, close, review, half } = await readyToHold(page, 1440, 900);
  const fees = await gate(page, FEES);
  const prices = await gate(page, /\/api\/v1\/venue\/best-prices(\?|$)/);

  fees.shut();
  await half.hover();
  await page.mouse.down();
  await expect(page.getByTestId('venue-close-reading')).toHaveText('Reading the price. Keep holding, or let go to cancel.');
  await page.mouse.move(700, 300);
  await expect(page.getByTestId('venue-close-let-go')).toBeInViewport({ ratio: 1 });
  await page.mouse.up();
  const feesTooLate = page.waitForResponse(FEES);
  fees.open();
  await feesTooLate;
  await expect(half).toBeEnabled();
  expect(world.intents).toEqual([]);

  for (const backOut of [
    () => page.keyboard.press('Escape'),
    () => page.mouse.wheel(0, 40),
    () => page.mouse.down({ button: 'right' }).then(() => page.mouse.up({ button: 'right' })),
  ]) {
    const read = page.waitForResponse(FEES);
    await half.hover();
    await page.mouse.down();
    await read;
    prices.shut();
    await expect(page.getByTestId('venue-close-holding')).toBeVisible();
    await backOut();
    await expect(page.getByTestId('venue-close-let-go')).toBeVisible();
    prices.open();
    await page.mouse.up();
    await expect(review).toHaveCount(0);
  }
  expect(world.intents).toEqual([]);

  const feesRead = page.waitForResponse(FEES);
  await half.hover();
  await page.mouse.down();
  await feesRead;
  prices.shut();
  // The hint lies over the key for an instant before it is put in its place. Here it lies there all the time.
  await page.addStyleTag({ content: '.xd-hold-tip::after { content: ""; position: absolute; inset: -600px; }' });
  await expect(page.getByTestId('venue-close-holding')).toContainText('Sell 0.125 BTC, never worse than 58,493 USDC. Let go to cancel.');
  await expect(page.getByTestId('venue-close-holding')).toBeInViewport({ ratio: 1 });
  prices.open();
  await expect(close.getByTestId('venue-close-outcome')).toBeInViewport({ ratio: 1 });
  await page.mouse.up();
  await expect(review).toHaveCount(0);
  expect(world.sent).toHaveLength(1);
  expect(world.intents.map(({ side, amount, reduceOnly }) => [side, amount, reduceOnly])).toEqual([['sell', '0.125', true]]);
});

// Catches: a close taken back at the last moment, after which the next hold and the review are both refused for an order that never was.
test('a hold taken back while its order is made ready frees its market: the next hold sends at once', async ({ page }) => {
  test.setTimeout(60_000);
  const { world, close, half } = await readyToHold(page, 1710, 1107);
  const ready = await gate(page, /\/api\/v1\/venue\/prepare$/);
  for (const backOut of [() => page.keyboard.press('Escape'), () => page.mouse.up()]) {
    ready.shut();
    const asked = page.waitForRequest(/\/venue\/prepare$/);
    await half.hover();
    await page.mouse.down();
    await asked;
    await backOut();
    await expect(page.getByTestId('venue-close-let-go')).toBeVisible();
    await page.mouse.up();
    ready.open();
  }
  expect(world.sent).toEqual([]);
  await half.hover();
  await page.mouse.down();
  await expect(close.getByTestId('venue-close-outcome')).toHaveText('Close of 0.125 BTC: Filled on the venue.');
  await page.mouse.up();
  expect(world.sent).toHaveLength(1);
});

// Catches: Enter held a moment too long, whose next press lands on Cancel in the review that the first one opened, or later on Confirm.
test('Enter held down on Close opens the review once, and it stays until Enter is pressed anew', async ({ page }) => {
  test.setTimeout(60_000);
  const { world, review, half } = await readyToHold(page, 1710, 1107);
  const enter = () => page.keyboard.down('Enter');
  await half.focus();
  await enter();
  await expect(review).toBeVisible();
  const stays = [];
  for (let repeat = 0; repeat < 30; repeat++) {
    await enter();
    await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
    stays.push(await review.isVisible());
  }
  expect(stays).not.toContain(false);
  await page.keyboard.up('Enter');
  await expect(review).toBeVisible();
  expect(world.sent).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(review).toHaveCount(0);
  expect(world.sent).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ isMobile: true, hasTouch: true });

  // Catches: words beside the key that push it, or the whole page, away from a finger that is still, so that no hold ever gets to its end;
  // and words that lie over the row's other keys once the finger is gone.
  test('a finger that holds still sends one order, also after a hold it took back', async ({ page }) => {
    const { world, close, half } = await readyToHold(page, 390, 844);
    const finger = await page.context().newCDPSession(page);
    await half.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await half.boundingBox();
    const press = () =>
      finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
    const lift = () => finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await press();
    await expect(page.getByTestId('venue-close-holding')).toBeVisible();
    await lift();
    const says = page.getByTestId('venue-close-let-go');
    await expect(says).toBeVisible();
    expect(await half.boundingBox()).toEqual({ x, y, width, height });
    expect(await covers(says, page.locator('tr[data-symbol="BTC-PERP"]').locator('button, input'))).toEqual([]);
    expect(world.intents).toEqual([]);

    await press();
    await expect(close.getByTestId('venue-close-outcome')).toBeVisible();
    await lift();
    expect(world.intents.map(({ side, amount, reduceOnly }) => [side, amount, reduceOnly])).toEqual([['sell', '0.125', true]]);
  });
});

/** Holds a button down with the mouse or with a finger, and lets it go. */
async function holder(page, touch) {
  const finger = touch ? await page.context().newCDPSession(page) : null;
  const touches = (type, touchPoints) => finger.send('Input.dispatchTouchEvent', { type, touchPoints });
  return {
    press: async (button) => {
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (finger) return touches('touchStart', [at]);
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
    },
    lift: () => (finger ? touches('touchEnd', []) : page.mouse.up()),
  };
}

for (const { by, use, size } of [
  { by: 'the mouse', use: {}, size: [1710, 1107] },
  { by: 'a finger', use: { isMobile: true, hasTouch: true }, size: [390, 844] },
])
  test.describe(`held with ${by}`, () => {
    test.use(use);

    // Catches: a review that takes the focus as it opens, which a running hold takes for the person doing something else and closes again. Only a real browser moves the focus.
    test('a hold that cannot send opens the review a tap opens, with the reason, and letting go leaves it open', async ({ page }) => {
      test.setTimeout(90_000);
      let world;
      let sizeNow = '0.25';
      await openDesk(page, ...size, async () => {
        await publishLiveFigures(page, { 'BTC-PERP': { minOrderNotional: '8000' } });
        await routeBusyAccount(page);
        await page.route(/\/api\/v1\/venue\/positions(\?|$)/, async (route) => route.fulfill(busyPositions({ 'BTC-PERP': sizeNow })));
        await routeOwnerSignedReview(page);
        world = await routeSessionVenue(page, { ...sessionWorld(), lost: 1 }, { closeSlippageBps: 50 });
      });
      if (use.hasTouch) await showPart(page, 'Positions');
      const row = page.locator('tr[data-symbol="BTC-PERP"]');
      const close = row.getByTestId('venue-close');
      const review = page.getByTestId('venue-close-review');
      const key = (percent) => close.getByRole('button', { name: `Close ${percent}%`, exact: true });
      const { press, lift } = await holder(page, use.hasTouch);
      const opens = async (percent, says, during = async () => {}) => {
        await close.locator('input').fill(String(percent));
        await press(key(percent));
        await during();
        await expect(review).toContainText(says);
        await lift();
        await expect(page.getByTestId('venue-close-let-go')).toHaveCount(0);
      };
      /** Its own keys can still be pressed, so letting go left it open. */
      const cancel = async () => {
        await review.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(review).toHaveCount(0);
      };

      await opens(100, 'Start trading session');
      await review.getByRole('button', { name: 'Start trading session', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Check before you sign', exact: true })
        .getByRole('button', { name: 'Continue in wallet', exact: true })
        .click();
      await expect(review.getByTestId('venue-session-ready')).toBeFocused();
      await cancel();

      await opens(50, 'under this venue’s smallest order of 8,000 USDC');
      await cancel();

      await opens(100, 'The position changed while you held, so nothing was sent.', async () => {
        await expect(page.getByTestId('venue-close-holding')).toBeVisible();
        sizeNow = '0.2';
      });
      await expect(review.locator('[data-line="close-size"]')).toHaveAttribute('data-value', '0.2');
      await cancel();
      expect(world.sent).toHaveLength(0);

      // A hold starts from the size in its row, and the table reads that again a moment later than the review did.
      await expect(row.getByText('0.2', { exact: true })).toBeVisible();
      await press(key(100));
      await expect(close.getByTestId('venue-close-outcome')).toContainText('Not known');
      await lift();
      await opens(100, 'The venue hasn’t answered your last close.');
      await cancel();
      expect(world.sent).toHaveLength(1);
    });
  });
