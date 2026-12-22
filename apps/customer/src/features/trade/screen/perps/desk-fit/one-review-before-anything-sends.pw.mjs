import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode, venueAsks } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};

const STATUS = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json;
const TEST_BREAKEVEN = {
  symbol: 'BTC-PERP',
  side: 'sell',
  quantity: '0.25',
  entryPrice: '58790.2',
  openingFees: '1.3766',
  closeFeeBps: '5.5',
  exactPrice: '58828.0617',
  triggerPrice: '58829',
  replaces: [`0x${'810004'.padStart(32, '0')}`],
  next: 'call_again',
};
const routeBreakeven = (page) =>
  page.route(/\/api\/v1\/venue\/protections\/breakeven(\?|$)/, (route) => {
    const prepared = {
      venueId: STATUS.venue.id,
      signer: route.request().postDataJSON().signer,
      nonce: '1',
      venueClientOrderId: `0x${'1'.padStart(32, '0')}`,
      typedData: {
        domain: { name: 'TEST venue', version: '1', chainId: STATUS.chainId },
        types: { Order: [{ name: 'action', type: 'string' }] },
        primaryType: 'Order',
        message: { action: 'TEST-breakeven' },
      },
      digest: `0x${'ab'.repeat(32)}`,
    };
    return route.fulfill({
      json: { ...TEST_BREAKEVEN, steps: [{ does: 'place_stop', actionKey: 'TEST-breakeven', prepared, reused: false }] },
    });
  });

const wholeIn = async (page, sheet) => {
  const box = await sheet.boundingBox();
  const { width, height } = page.viewportSize();
  expect(box.x, JSON.stringify(box)).toBeGreaterThanOrEqual(0);
  expect(box.y, JSON.stringify(box)).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, JSON.stringify(box)).toBeLessThanOrEqual(width + 0.5);
  expect(box.y + box.height, JSON.stringify(box)).toBeLessThanOrEqual(height + 0.5);
  expect({ wide: Math.round(box.width), fromEdge: Math.round(width - box.x - box.width) }, 'beside the order').toEqual({
    wide: 420,
    fromEdge: 10,
  });
};
const oneFoot = async (sheet, back, sends) => {
  const [box, first, last] = await Promise.all(
    [sheet, sheet.getByRole('button', { name: back, exact: true }), sheet.getByRole('button', { name: sends, exact: true })].map((one) =>
      one.boundingBox(),
    ),
  );
  expect(first.x + first.width, 'the way back stands first').toBeLessThanOrEqual(last.x);
  expect(Math.round(box.x + box.width - last.x - last.width), 'the key that sends ends at the edge').toBe(17);
  expect([Math.round(first.height), Math.round(last.height)]).toEqual([28, 28]);
};

// Catches: Breakeven, Reverse, Close, a cancelled stop or many cancelled orders reaching the venue on the first press, a stop leaving an open position without a word, or one of these reviews stretched over the chart by a rule of the row it opened from; a render test has no layout.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: Breakeven, Reverse, Close, cancelling a stop and cancelling many each show a review first and send nothing`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const asked = venueAsks(page);
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page);
      await routeOwnerSignedReview(page);
      await routeBreakeven(page);
    });
    const blotter = page.getByTestId('perps-blotter');
    const btc = blotter.getByTestId('venue-positions').locator('tr[data-symbol="BTC-PERP"]');
    await expect(btc).toBeVisible({ timeout: 30_000 });

    await btc.getByRole('button', { name: 'Stop to entry BTC-PERP' }).click();
    const breakeven = page.getByTestId('breakeven-review');
    await expect(breakeven).toBeVisible({ timeout: 20_000 });
    await wholeIn(page, breakeven);
    await oneFoot(breakeven, 'Cancel', 'Confirm stop to entry');
    await expect(page.getByTestId('exit-line-entry-actions').locator('button')).toHaveAccessibleName('Stop to entry BTC-PERP');
    expect(asked.sent).toEqual([]);
    await shot(page, `breakeven-${width}`);
    await breakeven.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(breakeven).toHaveCount(0);

    await btc.getByRole('button', { name: 'Flip BTC-PERP long to short' }).click();
    const reverse = page.getByRole('dialog', { name: 'Reverse BTC-PERP' });
    await expect(reverse.getByTestId('reverse-cost')).toBeVisible({ timeout: 20_000 });
    await expect(reverse.getByTestId('reverse-leaves-no-stop')).toBeVisible();
    await wholeIn(page, reverse);
    await oneFoot(reverse, 'Cancel', 'Sign the reverse');
    expect(asked.sent).toEqual([]);
    const dismiss = reverse.getByRole('button', { name: 'Close dialog', exact: true });
    expect(await dismiss.evaluate((key) => getComputedStyle(key).fontSize)).toBe('0px');
    const cross = await dismiss.boundingBox();
    expect([Math.round(cross.width), Math.round(cross.height)]).toEqual([28, 28]);
    await shot(page, `reverse-${width}`);
    await page.keyboard.press('Escape');
    await expect(reverse).toHaveCount(0);

    const close = btc.getByTestId('venue-close');
    await close.getByRole('button', { name: /^Close \d+%$/ }).click();
    await expect(page.getByTestId('venue-close-review')).toBeVisible({ timeout: 20_000 });
    const closing = page.getByRole('dialog', { name: 'Review the close of BTC-PERP' });
    await wholeIn(page, closing);
    await oneFoot(closing, 'Cancel', 'Confirm close');
    expect(asked.sent).toEqual([]);
    await shot(page, `close-${width}`);
    await page.keyboard.press('Escape');

    await blotter.getByRole('button', { name: 'Open orders', exact: true }).click();
    const many = blotter.getByTestId('venue-cancel-many').getByRole('button', { name: 'Cancel all in BTC-PERP (3)' });
    await many.click();
    const ask = page.getByTestId('venue-cancel-ask');
    await expect(ask).toContainText('with no stop', { timeout: 20_000 });
    await wholeIn(page, ask);
    expect(asked.sent).toEqual([]);
    await shot(page, `cancel-many-${width}`);
    await ask.getByRole('button', { name: 'Keep my orders' }).click();
    await expect(ask).toHaveCount(0);
    expect(asked.sent).toEqual([]);
  });
