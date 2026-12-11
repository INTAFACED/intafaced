import { node, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Spot's amount type set to dollars in Settings, Orders (issue 12946): after a reload the spot ticket takes dollars, and the
// coin amount they buy, rounded down to the market's step, is in the field and in the review; under the minimum it says so.
test('spot: with Dollars as its amount type, 20 buys the whole steps it covers at the ask, and 0.5 shows the minimum', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  // TEST: the venue takes every order it is asked about, locking what the order costs.
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = JSON.parse(route.request().postData());
    const value = {
      symbol: intent.symbol,
      kind: 'spot',
      lock: { amount: '18.318', asset: 'USDC' },
      role: 'taker',
      venueFee: { known: false },
      builderFee: { known: false },
      perpetual: null,
    };
    return route.fulfill({ json: { venueId: 'hyperliquid-testnet', asOf: new Date(DEMO_NOW).toISOString(), test: true, value } });
  });
  // TEST: the demo account's spot balance holds the USDC the order costs.
  await page.route(/\/api\/v1\/venue\/account-mode(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const spot = [{ asset: 'USDC', free: '8250.5', locked: '0', total: '8250.5' }];
    return route.fulfill({ json: { ...answer.json, value: { ...answer.json.value, spot } } });
  });

  await page.goto('/trade/futures');
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  await page.getByTestId('perps-settings-tab-orders').click();
  const unit = page.getByTestId('perps-settings-unit-spot');
  await unit.getByRole('combobox').click();
  await unit.getByRole('option', { name: 'Dollars (quote currency)' }).click();
  await expect(unit).toHaveAttribute('data-value', 'quote');

  await page.goto('/trade/spot/PURR-USDC');
  await page.reload();
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const form = page.locator('[data-testid="dk-form"][data-side="buy"]');
  const { ask } = demoAnswer('http://demo/api/v1/venue/best-prices?symbol=PURR-USDC', 'GET', null, { signedIn: true, now: DEMO_NOW }).json
    .value;
  // 20 USDC at 4.5795 covers 4.36 PURR; the market trades whole coins.
  expect(ask).toBe('4.5795');
  await form.getByRole('textbox', { name: 'Price', exact: true }).fill(ask);
  const total = form.getByRole('textbox', { name: 'Total' });
  await expect(total).toBeEditable();
  await total.fill('20');
  await expect(form.getByRole('textbox', { name: 'Amount' })).toHaveValue('4');
  await form.getByRole('button', { name: 'Buy PURR', exact: true }).click();
  const review = page.getByRole('alertdialog');
  await expect(review.locator('[data-line="amount"]')).toHaveText('4 PURR');
  await review.getByRole('button', { name: 'Cancel' }).click();

  await total.fill('0.5');
  await expect(form.getByTestId('venue-ticket-below-min')).toHaveText(
    'Under the venue’s smallest order: 3 PURR, which is 13.7385 USDC at this price.',
  );
  await expect(form.getByRole('button', { name: 'Buy PURR', exact: true })).toBeDisabled();
});
