import { connectDeskWallet, node, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Issue 12918: /trade/spot opens the new desk. With the venue on, /trade/spot/PURR-USDC draws the perp desk's frame in
// the shell Futures shares (its root `data-screen="spot"`), on that market, with its chart, ticket and order panels; from
// that desk a TEST limit buy is placed and then cancelled, each sent once, signed by the TEST wallet.
// TEST: the demo world records no preview, prepare, submit or new open order, so the door's answers here are TEST
// stand-ins in the door's own shapes; what each one carries is what the page sent. The live test network leg of the
// same place and cancel is J-cex-spot-01-hl-venue #10.
const SYMBOL = 'PURR-USDC';
const AT = new Date(DEMO_NOW).toISOString();
const ask = (url) => demoAnswer(url, 'GET', null, { signedIn: true, now: DEMO_NOW });
const STATUS = ask('http://demo/api/v1/venue/status').json;
const VENUE = STATUS.venue.id;
const CLIENT_ID = `0x${'1'.padStart(32, '0')}`;

/** The wallet's plain-words sheet before it signs, passed. */
async function continueInWallet(page) {
  const sheet = page.getByRole('dialog', { name: 'Check before you sign' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Continue in wallet' }).click();
}

/** The door's reads and writes for one TEST order: it rests once submitted and is gone once its cancel is submitted. */
async function answerDoor(page, sent) {
  const prepared = new Map();
  let resting = null;
  const fulfilDemo = (route, edit) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: edit(answer.json) });
  };
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => fulfilDemo(route, (json) => ({ ...json, tradesSignedBy: 'owner_wallet' })));
  // TEST: the account's spot balance holds the USDC the order locks.
  await page.route(/\/api\/v1\/venue\/account-mode(\?|$)/, (route) =>
    fulfilDemo(route, (json) => ({
      ...json,
      value: { ...json.value, spot: [{ asset: 'USDC', free: '8250.5', locked: '0', total: '8250.5' }] },
    })),
  );
  await page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) =>
    fulfilDemo(route, (json) => ({ ...json, value: resting ? [...json.value, resting] : json.value })),
  );
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    sent.previews.push(intent);
    const fee = { known: true, value: { asset: 'USDC', amount: '0.01' } };
    return route.fulfill({
      json: {
        venueId: VENUE,
        asOf: AT,
        test: true,
        value: {
          symbol: intent.symbol,
          kind: 'spot',
          lock: { asset: 'USDC', amount: '13.8' },
          role: 'maker',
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
          venueClientOrderId: CLIENT_ID,
          typedData: {
            domain: { name: 'TEST venue', version: '1', chainId: STATUS.chainId },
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
    sent.actions.push(intent);
    if (intent.kind === 'place_order')
      resting = {
        venueOrderId: '930001',
        venueClientOrderId: CLIENT_ID,
        symbol: intent.symbol,
        side: intent.side,
        type: 'limit',
        timeInForce: 'GTC',
        price: intent.price,
        amount: intent.amount,
        filled: '0',
        remaining: intent.amount,
        averagePrice: null,
        status: 'open',
        locked: '13.8',
        lockedAsset: 'USDC',
        reduceOnly: false,
        trigger: null,
        cancelReason: null,
        origin: 'user',
        originRef: null,
        label: null,
      };
    else resting = null;
    return route.fulfill({
      json: { actionKey, outcome: { definite: true, accepted: true, venueRef: actionKey, order: null, asOf: AT }, readBack: null },
    });
  });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`spot at ${width}x${height}: /trade/spot opens the new desk on its pair, and a TEST limit buy is placed and cancelled from it`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    const sent = { previews: [], actions: [] };
    await answerDoor(page, sent);
    await page.goto(`/trade/spot/${SYMBOL}`);
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    // The new desk: the shell's root names Spot, and the perp desk's frame is drawn once, on this pair.
    const shell = page.locator('[data-screen="spot"][data-palette="lime-a"]');
    await expect(shell).toHaveCount(1);
    await expect(page.locator('[data-screen="perps"]')).toHaveCount(0);
    await expect(shell.locator(`[data-market="${SYMBOL}"] [data-testid="perps-frame"]`)).toHaveCount(1);
    await expect(page.getByTestId('perps-bar')).toBeVisible();
    const phone = width < 600;
    if (phone) await showPart(page, 'Order');

    // Places a TEST limit buy from the desk's own ticket, well under the best bid, reviewed, confirmed and signed once.
    const { bid } = ask(`http://demo/api/v1/venue/best-prices?symbol=${SYMBOL}`).json.value;
    expect(bid).toBe('4.5342');
    await page
      .getByTestId('dk-order')
      .locator('[role=tab]', { hasText: /^Limit$/ })
      .click();
    const form = page.locator('form[data-testid="dk-form"][data-side="buy"]');
    await form.getByRole('textbox', { name: 'Price', exact: true }).fill('2.5');
    await form.getByRole('textbox', { name: 'Amount', exact: true }).fill('6');
    await form.getByRole('button', { name: 'Buy PURR', exact: true }).click();
    const review = page.locator('[role=dialog], [role=alertdialog]').filter({ hasText: /Review your buy/ });
    await expect(review).toBeVisible();
    await page.getByRole('button', { name: 'Confirm buy' }).click();
    await continueInWallet(page);
    await expect.poll(() => sent.actions.length).toBe(1);
    expect(sent.actions[0]).toMatchObject({ kind: 'place_order', symbol: SYMBOL, side: 'buy', type: 'limit', price: '2.5', amount: '6' });
    await page.keyboard.press('Escape');

    // It rests in the desk's Open orders, and is cancelled from there once.
    if (phone) await showPart(page, 'Positions');
    await page.locator('[role=tab]', { hasText: 'Open orders' }).first().click();
    const row = page.getByTestId('venue-open-orders').locator(`tr[data-client-order-id="${CLIENT_ID}"]`);
    await expect(row.locator('[data-cell="status"]')).toHaveText('Open', { timeout: 20_000 });
    await row.getByRole('button', { name: 'Cancel', exact: true }).click();
    await continueInWallet(page);
    await expect.poll(() => sent.actions.length).toBe(2);
    expect(sent.actions[1]).toMatchObject({ kind: 'cancel_order', symbol: SYMBOL });
    // TEST: the stand-in submit returns no read-back, so the panel tells the venue's acceptance alone.
    await expect(page.getByTestId('venue-bottom').getByTestId('venue-outcome')).toHaveText('The venue accepted it.');
    await expect(row).toHaveCount(0, { timeout: 20_000 });
    expect(sent.actions).toHaveLength(2);
  });
}
