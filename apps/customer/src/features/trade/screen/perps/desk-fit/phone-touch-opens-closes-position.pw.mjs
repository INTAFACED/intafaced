import { hiddenText, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();
test.use({ hasTouch: true });

const VENUE = 'test-venue';
const AT = new Date(DEMO_NOW).toISOString();
const CHAIN_ID = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.chainId;

async function answerDoor(page, sent) {
  const prepared = new Map();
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

async function tapWhole(control, name) {
  await control.scrollIntoViewIfNeeded();
  await expect(control, `${name} in the window`).toBeInViewport({ ratio: 1 });
  const top = await control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return hit && el.contains(hit) ? null : (hit?.outerHTML.slice(0, 160) ?? 'nothing');
  });
  expect(top, `${name} covered by`).toBeNull();
  await control.tap();
}

async function continueInWallet(page) {
  const sheet = page.getByRole('dialog', { name: 'Check before you sign' });
  await expect(sheet).toBeVisible();
  await tapWhole(sheet.getByRole('button', { name: 'Continue in wallet' }), 'Continue in wallet');
}

test('desk at 390x844 with touch: Long opens the ticket and sends one order, and a position card closes with one reduce-only order', async ({
  page,
}) => {
  const sent = { previews: [], orders: [] };
  await openDesk(page, 390, 844, () => answerDoor(page, sent));
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0)).toBe(true);

  await tapWhole(page.getByTestId('perps-phone-tabs').getByRole('button', { name: 'Chart', exact: true }), 'Chart');
  await tapWhole(page.getByTestId('perps-chart-long'), 'Long');
  const ticket = page.locator('.pd-phone-part:not([hidden]) [data-testid="perps-ticket"]');
  await expect(ticket).toBeVisible();
  await tapWhole(ticket.getByRole('combobox', { name: 'Order type', exact: true }), 'Order type');
  await tapWhole(page.getByRole('option', { name: 'Limit', exact: true }), 'Limit');
  const price = ticket.getByRole('textbox', { name: 'Price', exact: true });
  await tapWhole(price, 'Price');
  await price.fill('59000');
  const size = ticket.getByRole('textbox', { name: /^Size/ });
  await tapWhole(size, 'Size');
  await size.fill('0.01');
  await tapWhole(ticket.getByRole('button', { name: 'Review long', exact: true }), 'Review long');
  const review = page.getByTestId('venue-review');
  await expect(review).toBeVisible();
  await tapWhole(review.getByRole('button', { name: 'Add to long', exact: true }), 'Add to long');
  await continueInWallet(page);
  await expect.poll(() => sent.orders.length).toBe(1);
  expect(sent.orders[0]).toMatchObject({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    price: '59000',
    amount: '0.01',
    reduceOnly: false,
  });

  await expect(review.getByText('The venue accepted it.')).toBeVisible();
  await tapWhole(review.getByRole('button', { name: 'Back', exact: true }), 'Back');
  await expect(review).toHaveCount(0);

  await tapWhole(page.getByTestId('perps-phone-tabs').getByRole('button', { name: 'Positions', exact: true }), 'Positions');
  const card = page.getByTestId('perps-blotter').locator('tr[data-symbol="BTC-PERP"]');
  const close = card.locator('[data-testid="venue-close"]');
  await tapWhole(close.getByRole('button', { name: /^Close \d+%$/ }), 'Close');
  const closeReview = page.getByTestId('venue-close-review');
  await expect(closeReview).toBeVisible();
  const closeSize = await closeReview.locator('[data-line="close-size"]').getAttribute('data-value');
  const closeSide = await closeReview.locator('[data-line="close-side"]').getAttribute('data-value');
  await tapWhole(closeReview.getByRole('button', { name: 'Confirm close', exact: true }), 'Confirm close');
  await continueInWallet(page);
  await expect.poll(() => sent.orders.length).toBe(2);
  expect(sent.orders[1]).toMatchObject({ kind: 'place_order', symbol: 'BTC-PERP', side: closeSide, amount: closeSize, reduceOnly: true });
  const outcome = close.getByTestId('venue-close-outcome');
  await expect(outcome).toBeVisible();
  await expect.poll(() => hiddenText(outcome), { message: 'the whole answer can be read without scrolling' }).toEqual([]);
  expect(sent.orders).toHaveLength(2);
  expect(sent.previews).toHaveLength(2);
});

// Catches: a long answer to a close that runs off the right edge on one line, so a person reads "our own service ga" (#16702). A short one fits either way.
test('desk at 390x844 with touch: an answer longer than the phone is wide wraps, and all of it can be read', async ({ page }) => {
  const sent = { previews: [], orders: [] };
  await openDesk(page, 390, 844, async () => {
    await answerDoor(page, sent);
    await page.route(/\/api\/v1\/venue\/prepare(\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>TEST another version starts</title>' }),
    );
  });
  await tapWhole(page.getByTestId('perps-phone-tabs').getByRole('button', { name: 'Positions', exact: true }), 'Positions');
  const close = page.getByTestId('perps-blotter').locator('tr[data-symbol="BTC-PERP"] [data-testid="venue-close"]');
  await tapWhole(close.getByRole('button', { name: /^Close \d+%$/ }), 'Close');
  await tapWhole(page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }), 'Confirm close');
  const outcome = close.getByTestId('venue-close-outcome');
  await expect(outcome).toContainText('This press sent nothing: our own service gave no answer that could be read. Try again in a moment.');
  await expect.poll(() => hiddenText(outcome), { message: 'the whole answer can be read without scrolling' }).toEqual([]);
  expect(sent.orders).toEqual([]);
});
