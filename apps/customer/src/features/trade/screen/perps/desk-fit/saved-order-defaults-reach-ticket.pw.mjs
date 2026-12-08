import { node, routeDeskSettings, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// The desk's Settings, Orders page (issue 13321): perpetuals set to Post only and to dollars, kept on the account, start
// the ticket on both after a reload; an order typed in dollars is reviewed in dollars and in BTC, and the order the review
// asks the venue about, the one Confirm sends, carries that BTC size and Post only. Reset puts the market's own back.
test('desk at 1440x900: perpetual order defaults saved in Settings start the ticket, reach the order, and Reset clears them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  // TEST: the wallet signs each order, so the review is asked for without a trading session.
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  // TEST: the demo world has no answer for the review's preview; a post-only order rests, so the venue names it a maker.
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    const status = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW });
    const known = (value) => ({ known: true, value });
    return route.fulfill({
      json: {
        venueId: status.json.venue.id,
        asOf: new Date(DEMO_NOW).toISOString(),
        test: true,
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '100' },
          role: 'maker',
          venueFee: known({ asset: 'USDC', amount: '0.15' }),
          builderFee: known({ asset: 'USDC', amount: '0.1' }),
          perpetual: { leverageBps: 100000, marginMode: 'cross', initialMargin: known('100'), liquidationPrice: known('45500') },
        },
      },
    });
  });
  const previews = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && /\/api\/v1\/venue\/preview(\?|$)/.test(r.url())) previews.push(r.postDataJSON().intent);
  });
  const markets = demoAnswer('http://demo/api/v1/venue/markets', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value;
  const btc = markets.find((m) => m.symbol === 'BTC-PERP');
  // The market's own defaults: its first time in force, and a size in its base asset.
  expect(btc.timeInForce).toEqual(['GTC', 'IOC', 'ALO']);

  const open = async () => {
    await page.goto('/trade/futures');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  };
  const openOrdersSettings = async () => {
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-orders').click();
  };
  const ticket = page.getByTestId('perps-ticket');
  const tif = ticket.getByTestId('venue-ticket-tif');
  const unit = ticket.getByRole('combobox', { name: 'Size in', exact: true });

  await open();
  await expect(tif).toHaveAttribute('data-value', 'GTC');
  await expect(unit).toHaveValue('base');

  await openOrdersSettings();
  const perpTif = page.getByTestId('perps-settings-tif-perpetual');
  await perpTif.getByRole('combobox').click();
  await perpTif.getByRole('option', { name: 'Post only', exact: true }).click();
  await expect(perpTif).toHaveAttribute('data-value', 'ALO');
  const perpUnit = page.getByTestId('perps-settings-unit-perpetual');
  await perpUnit.getByRole('combobox').click();
  await perpUnit.getByRole('option', { name: 'Dollars (quote currency)', exact: true }).click();
  await expect(perpUnit).toHaveAttribute('data-value', 'quote');

  await page.reload();
  await open();
  await expect(tif).toHaveAttribute('data-value', 'ALO');
  await expect(tif.getByRole('combobox', { name: 'Time in force' })).toHaveValue('ALO');
  await expect(unit).toHaveValue('quote');

  // 1000 USDC at a 50000 limit is 0.02 BTC, a whole number of the market's 0.00001 steps.
  await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('50000');
  await ticket.getByRole('textbox', { name: 'Size (USDC)', exact: true }).fill('1000');
  await expect(ticket.getByTestId('perps-ticket-value-size')).toHaveAttribute('data-size', '0.02');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  await expect.poll(() => previews.length).toBe(1);
  expect(previews[0]).toMatchObject({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: '0.02',
    price: '50000',
    timeInForce: 'ALO',
  });
  const review = page.getByRole('dialog', { name: 'Review: open long' });
  const size = review.locator('[data-line="order-size"]');
  await expect(size).toHaveAttribute('data-size', '0.02');
  await expect(size).toHaveText('0.02 BTC');
  const worth = review.locator('[data-line="order-value"]');
  await expect(worth).toHaveAttribute('data-value', '1000');
  await expect(worth).toHaveText(/^1,?000(\.0+)? USDC$/);

  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);

  // Reset: the ticket starts on the market's own defaults again, kept across a reload.
  await openOrdersSettings();
  await page.getByTestId('perps-settings-orders-reset').click();
  await expect(perpTif).toHaveAttribute('data-value', '');
  await expect(perpUnit).toHaveAttribute('data-value', 'base');
  await page.reload();
  await open();
  await expect(tif).toHaveAttribute('data-value', 'GTC');
  await expect(unit).toHaveValue('base');
  await expect(ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true })).toBeVisible();
});
