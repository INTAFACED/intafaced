import { across, openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};
const AT = new Date(DEMO_NOW).toISOString();
const STATUS = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json;
const taken = (order = null) => ({ definite: true, accepted: true, venueRef: null, order, asOf: AT });
const filled = ({ symbol, side, amount, price, reduceOnly }, n) => ({
  venueOrderId: String(n),
  venueClientOrderId: null,
  symbol,
  side,
  type: 'market',
  timeInForce: 'IOC',
  price,
  amount,
  filled: amount,
  remaining: '0',
  averagePrice: price,
  status: 'filled',
  locked: '0',
  lockedAsset: 'USDC-PERP',
  reduceOnly,
  trigger: null,
  cancelReason: null,
  origin: 'user',
  originRef: null,
  label: null,
});

async function routeSessionVenue(page) {
  const world = { agent: null, live: false, intents: [], sent: [], lost: 1, reversed: null };
  const prepared = (actionKey, signer, intent) => ({
    actionKey,
    reused: false,
    signed: false,
    lastOutcome: null,
    prepared: {
      venueId: STATUS.venue.id,
      signer,
      nonce: '1',
      venueClientOrderId: null,
      typedData: {
        domain: { name: 'TEST venue', version: '1', chainId: STATUS.chainId },
        types: { Action: [{ name: 'action', type: 'string' }] },
        primaryType: 'Action',
        message: { action: intent },
      },
      digest: `0x${'cd'.repeat(32)}`,
    },
  });
  const answer = (path, reply) =>
    page.route(new RegExp(`/api/v1/venue/${path}(\\?|$)`), (route) => {
      const json = reply(route.request());
      return json ? route.fulfill({ json }) : route.fallback();
    });
  await answer('status', () => ({ ...STATUS, tradesSignedBy: 'session_key', reversesTogether: true }));
  await answer('session', (request) => ({
    venueId: STATUS.venue.id,
    owner: new URL(request.url()).searchParams.get('owner'),
    asOf: AT,
    current: world.live
      ? {
          sessionId: 'TEST.1',
          actionKey: 'TEST-session',
          agentAddress: world.agent,
          validUntil: null,
          state: 'live',
          replacedBy: null,
          refusal: null,
        }
      : null,
  }));
  await answer('session/start', (request) => {
    const { owner, agentAddress } = request.postDataJSON();
    world.agent = agentAddress;
    return { ...prepared('TEST-session', { role: 'owner', address: owner }, 'TEST-session'), sessionId: 'TEST.1' };
  });
  await answer('prepare', (request) => {
    const { intent, signer } = request.postDataJSON();
    world.intents.push(intent);
    const key = intent.clientOrderKey ?? intent.actionKey;
    const before = world.sent.find((one) => one.actionKey === key);
    const first = prepared(key, signer, key);
    return before ? { ...first, reused: true, signed: true, lastOutcome: { definite: false, reason: 'timeout' } } : first;
  });
  await answer('submit', (request) => {
    const { actionKey, signature } = request.postDataJSON();
    if (actionKey === 'TEST-session') {
      world.live = true;
      return { actionKey, outcome: taken(), readBack: null };
    }
    world.sent.push({ actionKey, signature });
    if (world.lost-- > 0) return { actionKey, outcome: { definite: false, reason: 'timeout' }, readBack: null };
    const intent = world.intents.at(-1);
    if (intent.kind !== 'place_orders') return { actionKey, outcome: taken(filled(intent, 1)), readBack: null };
    world.reversed = intent.orders[1].amount;
    return { actionKey, outcome: { ...taken(), legs: intent.orders.map((one, n) => taken(filled(one, n))) }, readBack: null };
  });
  await page.route(/\/api\/v1\/venue\/positions(\?|$)/, async (route) => {
    if (!world.reversed) return route.fallback();
    const position = {
      symbol: 'BTC-PERP',
      side: 'short',
      size: world.reversed,
      entryPrice: '59990',
      markPrice: '59990',
      unrealisedPnl: '0',
      marginMode: 'cross',
      margin: '1469.76',
      leverageBps: 100_000,
      liquidationPrice: { known: true, value: '65400' },
      maintenanceMargin: { known: true, value: '10' },
    };
    return route.fulfill({ json: { venueId: STATUS.venue.id, asOf: AT, reportedAt: AT, test: true, value: [position] } });
  });
  return world;
}

const drawnOver = (locator) =>
  locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [0.1, 0.5, 0.9]
      .map((share) => document.elementFromPoint(box.left + box.width * share, box.top + box.height / 2))
      .filter((top) => top !== el && !el.contains(top))
      .map((top) => (top ? `${top.tagName}.${top.className} "${top.textContent}"` : 'out of view'));
  });

// Catches: a close or a reverse with no trading session running that ends at a sentence, an answer drawn over the Close key and its percent, or a reverse that leaves the new position without a stop and no way to one; only a laid-out desk shows any of it.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: with no trading session, a position closes and turns round from its own row, in one review and one confirm`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    let world;
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page);
      await routeOwnerSignedReview(page);
      world = await routeSessionVenue(page);
    });
    const row = page.getByTestId('venue-blotter').getByTestId('venue-positions').locator('tr[data-symbol="BTC-PERP"]');
    const close = row.getByTestId('venue-close');
    const percent = close.locator('input');
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(percent).toHaveValue('100');
    await percent.fill('40');
    const closeKey = close.getByRole('button', { name: 'Close 40%', exact: true });
    await closeKey.click();
    const review = page.getByTestId('venue-close-review');
    await expect(review.getByRole('button', { name: 'Start trading session', exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(review.getByRole('button', { name: 'Confirm close', exact: true })).toHaveCount(0);
    await shot(page, `close-starts-session-${width}`);
    await review.getByRole('button', { name: 'Start trading session', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Check before you sign', exact: true })
      .getByRole('button', { name: 'Continue in wallet', exact: true })
      .click({ timeout: 20_000 });
    await expect(review.getByTestId('venue-session-ready')).toBeFocused({ timeout: 20_000 });
    expect(world.intents).toEqual([]);
    await review.getByRole('button', { name: 'Confirm close', exact: true }).click();
    await expect(review).toHaveCount(0);
    expect(world.sent).toHaveLength(1);

    const outcome = close.getByTestId('venue-close-outcome');
    await expect(outcome).toBeVisible();
    await outcome.scrollIntoViewIfNeeded();
    await shot(page, `close-answer-in-row-${width}`);
    expect(await drawnOver(closeKey)).toEqual([]);
    expect(await drawnOver(percent)).toEqual([]);
    expect(await drawnOver(row.getByRole('button', { name: 'Reverse BTC-PERP' }))).toEqual([]);
    expect(across(await outcome.boundingBox(), await page.getByTestId('venue-blotter').boundingBox())).toBe(true);
    expect((await percent.boundingBox()).width).toBeGreaterThanOrEqual(36);

    await closeKey.click();
    await expect(review.getByTestId('venue-close-same-again')).toBeVisible({ timeout: 20_000 });
    await review.getByRole('button', { name: 'Confirm close', exact: true }).click();
    await expect(review).toHaveCount(0);
    expect(world.sent).toHaveLength(2);
    expect(world.sent[1]).toEqual(world.sent[0]);

    await row.getByRole('button', { name: 'Reverse BTC-PERP' }).click();
    const reverse = page.getByRole('dialog', { name: 'Reverse BTC-PERP' });
    const sign = reverse.getByRole('button', { name: 'Sign the reverse', exact: true });
    await expect(sign).toBeVisible({ timeout: 20_000 });
    await expect(reverse.getByTestId('reverse-leaves-no-stop')).toContainText('the venue drops them when it closes');
    await shot(page, `reverse-review-${width}`);
    await sign.click();
    await expect(reverse.getByTestId('reverse-outcome')).toContainText('now 0.25 BTC short', { timeout: 20_000 });
    await expect(sign).toHaveCount(0);
    expect(world.sent).toHaveLength(3);
    expect(world.intents.at(-1).orders.map((one) => [one.side, one.amount, one.reduceOnly])).toEqual([
      ['sell', '0.25', true],
      ['sell', '0.25', false],
    ]);
    await shot(page, `reverse-done-${width}`);
    await reverse.getByRole('button', { name: 'Set a stop for the short', exact: true }).click();
    await expect(reverse).toHaveCount(0);
    const exits = page.getByRole('dialog', { name: 'Exit orders for BTC-PERP' });
    await expect(exits.getByRole('button', { name: /^Stop (loss|market)$/, pressed: true })).toBeVisible();
    await expect(exits.getByRole('textbox', { name: 'Size to close' })).toHaveValue('0.25');
  });
