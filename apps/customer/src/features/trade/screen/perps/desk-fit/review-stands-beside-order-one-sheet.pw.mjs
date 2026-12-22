import {
  boxOf,
  openDesk,
  publishLiveFigures,
  routeOwnerSignedReview,
  sized,
  useDemoNode,
  venueAsks,
} from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { venueAnswers } from '../testing/command-window.test-util.mjs';
import { shot } from '../testing/link-desk.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const drawnSheets = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('dialog[open]')]
      .filter((sheet) => getComputedStyle(sheet).visibility === 'visible')
      .map((sheet) => ({
        title: sheet.querySelector('h2')?.textContent,
        dims: getComputedStyle(sheet, '::backdrop').backgroundColor,
      })),
  );
const dimLayers = (page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll('dialog[open]')].filter((sheet) => {
        const back = getComputedStyle(sheet, '::backdrop');
        return back.visibility === 'visible' && !/^(transparent|rgba\(\d+, \d+, \d+, 0\))$/.test(back.backgroundColor);
      }).length,
  );

// Catches: a review drawn as a second window over the form it came from, with two titles and the desk dimmed twice, or one drawn over the chart's own prices; only a browser draws the top layer, its backdrops and where they lie.
for (const [width, height, wide] of [
  [1100, 900, 400],
  [1440, 900, 420],
  [2560, 1440, 420],
])
  test(`desk at ${width}x${height}: a stop’s review takes the place of its form beside the order, the chart’s prices stay in view, and Back returns what was typed`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const asked = venueAsks(page);
    await openDesk(page, width, height, () => venueAnswers(page));
    const row = page.getByTestId('venue-positions').locator('tr[data-symbol="BTC-PERP"]').first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.getByRole('button', { name: 'Exit orders BTC-PERP', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Exit orders for BTC-PERP', exact: true });
    await expect(form).toBeVisible();
    await form.getByRole('button', { name: 'Stop loss', exact: true }).click();
    const trigger = form.getByRole('textbox', { name: 'Trigger price', exact: true });
    await trigger.fill('55000');
    const formBox = await boxOf(form);
    await shot(page, `exit-form-${width}`);
    await form.getByRole('button', { name: 'Arm exit order', exact: true }).click();

    const review = page.getByTestId('protect-arm-review');
    await expect(review).toBeVisible({ timeout: 20_000 });
    await expect(review.getByRole('heading')).toHaveText('Review stop loss on BTC-PERP');
    expect(await drawnSheets(page), 'one sheet').toHaveLength(1);
    expect(await dimLayers(page), 'one dim layer').toBe(1);
    const box = await boxOf(review);
    expect({ wide: Math.round(box.width), fromEdge: Math.round(width - box.right) }).toEqual({ wide, fromEdge: 10 });
    expect([Math.round(box.x), Math.round(box.y)], 'where the form was').toEqual([Math.round(formBox.x), Math.round(formBox.y)]);
    expect(box.bottom, 'whole in the window').toBeLessThanOrEqual(height - 9);
    expect(await sized(review, 'border-top-left-radius', 'padding-left')).toEqual({
      'border-top-left-radius': '12px',
      'padding-left': '16px',
    });
    const plot = await boxOf(page.getByTestId('perps-chart'));
    if (width >= 1280) expect(plot.right, 'the chart and its price scale stay in view').toBeLessThanOrEqual(box.x);
    await expect(review.getByRole('button', { name: 'Back', exact: true })).toBeFocused();
    for (const line of await review.locator('dl > div').all()) {
      const { height: tall } = await boxOf(line);
      expect(tall, await line.textContent()).toBeGreaterThanOrEqual(28);
      expect(tall, await line.textContent()).toBeLessThanOrEqual(30);
    }
    await expect(review.getByRole('button', { name: 'Confirm stop loss', exact: true })).toBeEnabled();
    await shot(page, `stop-review-${width}`);

    await review.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveValue('55000');
    expect(await drawnSheets(page)).toHaveLength(1);
    expect(await dimLayers(page)).toBe(1);
    await page.keyboard.press('Escape');
    await expect(form).toHaveCount(0);
    expect(asked.sent).toEqual([]);
  });

// Catches: one review whose way back stands where another's sending key does, so a hurried press sends instead of stepping back, or reviews in two sizes of title and key; a render test has no layout.
test('desk at 1440x900: the order, close and stop reviews put the way back first and the key that sends last, at one edge and in one size', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const asked = venueAsks(page);
  await openDesk(page, 1440, 900, () => venueAnswers(page));
  const sheet = page.locator('dialog[open]:visible');
  const drawn = async (back, sends) => {
    await expect(sheet.getByRole('button', { name: sends, exact: true })).toBeEnabled({ timeout: 20_000 });
    const [box, first, last] = await Promise.all(
      [sheet, sheet.getByRole('button', { name: back, exact: true }), sheet.getByRole('button', { name: sends, exact: true })].map(boxOf),
    );
    return {
      wide: Math.round(box.width),
      title: await sized(sheet.getByRole('heading').first(), 'font-size', 'font-weight'),
      sendsFromEdge: Math.round(box.right - last.right),
      backFirst: first.right <= last.x,
      tall: [Math.round(first.height), Math.round(last.height)],
    };
  };
  const ONE = { wide: 420, title: { 'font-size': '16px', 'font-weight': '580' }, sendsFromEdge: 17, backFirst: true, tall: [28, 28] };
  const row = page.getByTestId('venue-positions').locator('tr[data-symbol="BTC-PERP"]').first();

  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  await expect(page.getByTestId('venue-review')).toBeVisible({ timeout: 20_000 });
  await shot(page, 'order-review-1440');
  expect(await drawn('Back', 'Add to long'), 'order').toEqual(ONE);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  await row.getByRole('button', { name: /^Close \d+%$/ }).click();
  await expect(page.getByTestId('venue-close-review')).toBeVisible({ timeout: 20_000 });
  expect(await drawn('Cancel', 'Confirm close'), 'close').toEqual(ONE);
  await shot(page, 'close-review-1440');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  await row.getByRole('button', { name: 'Exit orders BTC-PERP', exact: true }).click();
  await sheet.getByRole('button', { name: 'Stop loss', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Trigger price', exact: true }).fill('55000');
  await sheet.getByRole('button', { name: 'Arm exit order', exact: true }).click();
  await expect(page.getByTestId('protect-arm-review')).toBeVisible({ timeout: 20_000 });
  expect(await drawn('Back', 'Confirm stop loss'), 'stop').toEqual(ONE);
  expect(asked.sent).toEqual([]);
});

// Catches: the keys that cancel several orders scrolled out of reach under the list, or a confirm that waits drawn in green as if losing a stop went well; only a browser lays out a panel and paints a key.
test('desk at 1440x900: cancelling several orders keeps one line at the foot of the list, and its confirm is never green', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, async () => {
    await publishLiveFigures(page);
    await routeBusyAccount(page);
    await routeOwnerSignedReview(page);
  });
  const blotter = page.getByTestId('perps-blotter');
  await blotter.getByRole('button', { name: 'Open orders', exact: true }).click();
  const many = blotter.getByTestId('venue-cancel-many');
  const foot = await boxOf(many);
  const panel = await boxOf(page.locator('[data-type="positions"] > .pd-panel-body').first());
  expect(Math.round(foot.height)).toBe(32);
  expect(Math.abs(foot.bottom - panel.bottom), 'at the panel’s end').toBeLessThanOrEqual(1);
  await expect(many.getByRole('button', { name: 'Cancel all in BTC-PERP (3)' })).toBeInViewport({ ratio: 1 });
  await shot(page, 'open-orders-1440');
  await many.getByRole('button', { name: 'Cancel all in BTC-PERP (3)' }).click();
  const ask = page.getByTestId('venue-cancel-ask');
  await expect(ask).toContainText('with no stop', { timeout: 20_000 });
  await expect(ask.getByRole('button', { name: 'Keep my orders' })).toBeFocused();
  const greens = await ask.locator('footer button').evaluateAll((keys) =>
    keys.flatMap((key) => {
      const { boxShadow, borderColor, backgroundColor } = getComputedStyle(key);
      return [...`${boxShadow} ${borderColor} ${backgroundColor}`.matchAll(/rgba?\((\d+), (\d+), (\d+)/g)]
        .map(([, r, g, b]) => [Number(r), Number(g), Number(b)])
        .filter(([r, g, b]) => g > r + 24 && g > b + 24);
    }),
  );
  expect(greens).toEqual([]);
});
