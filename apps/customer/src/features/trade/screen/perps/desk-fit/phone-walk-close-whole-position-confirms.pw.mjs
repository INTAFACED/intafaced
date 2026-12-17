import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

const VENUE = 'test-venue';
const AT = new Date(DEMO_NOW).toISOString();
const CHAIN_ID = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.chainId;

async function answerDoor(page, sent) {
  const prepared = new Map();
  await page.route(/\/api\/v1\/venue\/best-prices(\?|$)/, (route) => {
    if (sent.holdBest) return;
    return route.fallback();
  });
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    sent.previews.push(intent);
    const fee = { known: true, value: { asset: 'USDC', amount: '0.01' } };
    return route.fulfill({
      json: {
        venueId: VENUE,
        asOf: AT,
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '60' },
          role: 'taker',
          venueFee: fee,
          builderFee: fee,
          builderFeeBps: null,
          perpetual: null,
        },
      },
    });
  });
  await page.route(/\/api\/v1\/venue\/prepare(\?|$)/, (route) => {
    const body = route.request().postDataJSON();
    const actionKey = `TEST-action-${prepared.size + 1}`;
    prepared.set(actionKey, body.intent);
    return route.fulfill({
      json: {
        actionKey,
        prepared: {
          venueId: VENUE,
          signer: body.signer,
          nonce: String(prepared.size),
          venueClientOrderId: `0x${String(prepared.size).padStart(32, '0')}`,
          typedData: {
            domain: { name: 'TEST venue', version: '1', chainId: CHAIN_ID },
            types: { Order: [{ name: 'action', type: 'string' }] },
            primaryType: 'Order',
            message: { action: actionKey },
          },
          digest: `0x${'ab'.repeat(32)}`,
        },
        reused: false,
        signed: false,
        lastOutcome: null,
      },
    });
  });
  await page.route(/\/api\/v1\/venue\/submit(\?|$)/, (route) => {
    const { actionKey } = route.request().postDataJSON();
    const intent = prepared.get(actionKey);
    sent.orders.push(intent);
    return route.fulfill({
      json: {
        actionKey,
        outcome: { definite: true, accepted: true, venueRef: actionKey, order: null, asOf: AT },
        readBack: null,
      },
    });
  });
}

async function betaFunding(page) {
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const json = structuredClone(answer.json);
    for (const m of Array.isArray(json.value) ? json.value : [])
      if (m.funding?.known) m.funding.value = { ...m.funding.value, rate: '-0.0001487584' };
    return route.fulfill({ status: answer.status ?? 200, json });
  });
}

test("desk at the walk's phone size: Close 100% on a position card says at once it is reading, opens its review though the venue never answers best prices, and Confirm close sends one reduce-only order for the whole position", async ({
  page,
}) => {
  const sent = { previews: [], orders: [], holdBest: false };
  await openDesk(page, 390, 844, async () => {
    await answerDoor(page, sent);
    await betaFunding(page);
  });
  await showPart(page, 'Positions');
  const row = page.getByTestId('venue-positions').locator('tr[data-symbol="BTC-PERP"]');
  await row.waitFor({ timeout: 20_000 });
  const close = row.getByTestId('venue-close');
  await close.getByRole('textbox').fill('100');
  sent.holdBest = true;
  await close.getByRole('button', { name: 'Close 100%' }).click({ timeout: 20_000 });
  await expect(close.getByTestId('venue-close-reading')).toBeVisible({ timeout: 2_000 });
  await expect(close.getByRole('button', { name: 'Close 100%' })).toBeDisabled();
  const review = page.getByTestId('venue-close-review');
  const size = await review.locator('[data-line="close-size"]').getAttribute('data-value', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Confirm close', exact: true }).click({ timeout: 20_000 });
  const check = page.getByRole('dialog', { name: 'Check before you sign' });
  await check.getByRole('button', { name: 'Continue in wallet' }).click({ timeout: 20_000 });
  await expect.poll(() => sent.orders.length).toBe(1);
  expect(sent.orders[0]).toMatchObject({ kind: 'place_order', symbol: 'BTC-PERP', reduceOnly: true });
  expect(sent.orders[0].amount).toBe(size);
});
