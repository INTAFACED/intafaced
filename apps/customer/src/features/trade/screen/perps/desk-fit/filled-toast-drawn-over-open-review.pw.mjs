import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const AT = new Date(DEMO_NOW).toISOString();
const CHAIN_ID = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.chainId;

/** The venue's door for one market order, which fills whole (TEST answers). */
async function fillsWhole(page) {
  const prepared = new Map();
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    const fee = { known: true, value: { asset: 'USDC', amount: '0.01' } };
    return route.fulfill({
      json: {
        venueId: 'test-venue',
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
          venueId: 'test-venue',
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
    const order = {
      venueOrderId: 'TEST-1',
      venueClientOrderId: `0x${'1'.padStart(32, '0')}`,
      symbol: intent.symbol,
      side: intent.side,
      type: intent.type,
      timeInForce: intent.timeInForce,
      price: intent.price ?? '60000',
      amount: intent.amount,
      filled: intent.amount,
      remaining: '0',
      averagePrice: '60000',
      status: 'filled',
      locked: '0',
      lockedAsset: 'USDC',
      reduceOnly: false,
    };
    return route.fulfill({
      json: { actionKey, outcome: { definite: true, accepted: true, venueRef: actionKey, order, asOf: AT }, readBack: null },
    });
  });
}

// Catches: the fill's toast covered by the still-open order review, or a toast over the review stopping a press on
// its keys; only a browser draws the top layer and hit-tests it, and no other desk test raises a toast while a review is open.
test('desk at 1440x900: after Open long fills, the Filled toast is drawn over the still-open review, presses pass through it to the review but its close key, which takes it away (#14974)', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => fillsWhole(page));
  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
  await ticket.getByRole('button', { name: 'Review long' }).click({ timeout: 5_000 });
  const review = page.getByTestId('venue-review');
  await review.getByRole('button', { name: 'Open long', exact: true }).click();
  await page.getByRole('dialog', { name: 'Check before you sign' }).getByRole('button', { name: 'Continue in wallet' }).click();

  const toast = page.locator('[data-slot="toast"]', { hasText: 'Filled on the venue.' });
  await expect(toast).toBeVisible();
  await expect(page.locator('dialog:modal'), 'the review is still open').toHaveCount(1);
  const at = await toast.evaluate((el) => {
    const centre = (node) => {
      const r = node.getBoundingClientRect();
      return document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    };
    const name = (node) => node?.outerHTML.slice(0, 160) ?? 'nothing';
    const close = el.querySelector('[data-part="close"]');
    const closeHit = centre(close);
    const pressed = centre(el);
    // Hit-testing follows what is drawn on top: taking presses for a moment, the toast is what its centre hits.
    el.style.pointerEvents = 'auto';
    const drawn = centre(el);
    el.style.pointerEvents = '';
    return {
      drawnOnTop: drawn && el.contains(drawn) ? null : name(drawn),
      closeKey: closeHit && close.contains(closeHit) ? null : name(closeHit),
      pressReaches: pressed?.closest('dialog:modal') && !pressed.closest('[data-slot="toast-region"]') ? null : name(pressed),
    };
  });
  expect(at.drawnOnTop, 'the toast is drawn under').toBeNull();
  expect(at.closeKey, 'its close key is covered by').toBeNull();
  expect(at.pressReaches, 'a press on the toast reaches the review, not').toBeNull();
  await toast.getByRole('button').click();
  await expect(toast, 'its close key takes it away under the open review').toHaveCount(0);
  await expect(page.locator('dialog:modal'), 'and the review stays open').toHaveCount(1);
});
