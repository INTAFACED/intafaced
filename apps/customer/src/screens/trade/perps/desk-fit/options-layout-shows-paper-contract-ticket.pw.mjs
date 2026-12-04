import { node, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';
import { testChain } from '../../options/fixtures.ts';

useDemoNode();

/** svc-trade's options policy as it answers with no settlement rule published (`optionsPolicyAnswer`, trade-call-schemas.ts). */
const OPTIONS_POLICY = {
  socket: 'socket.options-settlement-asset-law',
  settlementLawUnsetCode: 'trade.options_settlement_law_unset',
  fixingUnconfiguredCode: 'trade.options_fixing_unconfigured',
  termsIncompleteCode: 'trade.options_terms_incomplete',
  settlementAssetLawStamped: false,
  settlementFixingConfigured: false,
  statusLine: 'TEST',
  residual: 'TEST',
  blockers: ['settlement_asset_law', 'settlement_fixing', 'european_terms'],
  allowed: {
    nonOptionsListing: true,
    optionsListing: false,
    optionsOrders: true,
    paperOptionsOrders: true,
    liveOptionsOrders: false,
  },
  europeanOnly: true,
  fullCollateralV1: true,
  inventsLiveSet: false,
  inventsSettlementAsset: false,
  inventsIvSurface: false,
  ordersStillRefuseUntilEngine: false,
  liveOrdersStillRefuse: true,
  paperEngine: true,
};

/** svc-trade's options catalogue with the TEST figures of a test stack (`optionsCatalogueAnswer`, trade-call-schemas.ts). */
const OPTIONS_CATALOGUE = {
  rows: testChain
    .filter((m) => m.strike)
    .map((m) => ({
      marketId: m.symbol,
      symbol: m.symbol,
      underlying: m.base,
      expiry: m.expiryDatetime,
      strike: m.strike,
      type: m.optionType,
      style: 'european',
      settlement: 'TEST',
      bid: '1830',
      ask: '1890',
      iv: '0.54',
      openInterest: '845',
      volume: '312',
      chanceOfProfit: { buy: '0.2178', sell: '0.7805' },
      delta: '0.3301',
      test: true,
      quoteReason: 'no_quote_feed',
    })),
  nextCursor: null,
  reason: 'trade.options_settlement_law_unset',
  quoteReason: 'no_quote_feed',
};

// The Options layout with paper (TEST) contracts listed: the contract picked opens the ticket over the desk, whole in the
// window, its figures say TEST, and Simulated returns draws its result at expiry inside the chain's panel.
for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: the Options layout shows a paper contract, its ticket and its returns`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.route(/\/api\/v1\/markets(\?|$)/, (route) => route.fulfill({ json: testChain }));
    await page.route(/\/options\.policy(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_POLICY } } }));
    await page.route(/\/options\.catalogue(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_CATALOGUE } } }));
    // The paper contracts have never traded: svc-trade's candles for them are none.
    await page.route(/\/api\/v1\/ohlcv\/TEST-BTC-/, (route) => route.fulfill({ json: [] }));
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
    if (width < 1024) await showPart(page, 'Options');
    const chain = page.getByTestId('perps-option-chain');
    const shot = (name) =>
      process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-${width}.png` }) : undefined;
    const contract = chain.locator('[data-symbol="TEST-BTC-25DEC26-60000-C"]');
    await expect(contract.getByRole('button', { name: /at 1,890 TEST$/ })).toBeVisible();
    await contract.scrollIntoViewIfNeeded();
    await shot('options-chain');
    // Every figure is whole, its TEST label included.
    const cells = await contract.getByRole('cell').evaluateAll((all) => all.map((el) => [el.textContent, el.scrollWidth - el.clientWidth]));
    expect(cells.slice(2, 6)).toEqual([
      ['312 TEST', 0],
      ['845 TEST', 0],
      ['21.8% TEST', 0],
      ['0.3301 TEST', 0],
    ]);
    // Side, type and expiry show above the chain with nothing pressed first.
    await expect(chain.getByRole('group', { name: 'Buy or sell' })).toBeVisible();
    await expect(chain.getByRole('group', { name: 'Call or put' })).toBeVisible();
    await expect(chain.getByLabel('Expiry')).toBeVisible();
    // A press anywhere on the row opens its ticket on one contract at the ask, with the mark and ask under the price.
    await contract.locator('.chain-strike').click();
    const ticket = page.getByTestId('perps-option-ticket');
    await expect(ticket.getByLabel('Size in contracts')).toHaveValue('1');
    await expect(ticket.getByLabel('Limit price')).toHaveValue('1890');
    await expect(ticket.getByTestId('perps-option-quote')).toHaveText('Mark 1,860 TEST · Ask 1,890 TEST');
    await ticket.getByRole('button', { name: 'Close the option ticket' }).click();
    await expect(ticket).toBeHidden();
    // Enter on the row, as on a key, opens it too.
    await contract.focus();
    await page.keyboard.press('Enter');
    await expect(ticket).toBeVisible();
    await ticket.getByLabel('Limit price').fill('500');
    await shot('option-ticket');
    const box = await ticket.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5);
    await expect(ticket.getByRole('button', { name: 'Review order' })).toBeEnabled();
    // Long and Short at a phone's foot fill the perpetual ticket: not while the option ticket is shown.
    await expect(page.getByTestId('venue-phone-bar')).toBeHidden();
    await ticket.getByRole('button', { name: 'Close the option ticket' }).click();
    // / puts focus in the desk's market search.
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('/');
    await expect(page.locator('.pd-room .pd-panel-search input:visible').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Simulated returns', exact: true }).click();
    await expect(chain.getByText('60,500 TEST')).toBeVisible();
    const line = await chain.getByRole('img', { name: 'Line chart of the result at expiry' }).boundingBox();
    const panel = await chain.boundingBox();
    await shot('option-returns');
    expect(line.y + line.height).toBeLessThanOrEqual(panel.y + panel.height + 0.5);
    // The chart is now the contract's own: with no trade it draws nothing and says so; Sell to open brings the ticket
    // up at the bid.
    if (width < 1024) await showPart(page, 'Chart');
    const contractChart = page.getByTestId('perps-contract-chart');
    await expect(contractChart).toContainText('No trade on this contract, so there is no price history to draw.');
    await expect(contractChart.locator('svg')).toHaveCount(0);
    await shot('contract-chart');
    await contractChart.getByRole('button', { name: /^Sell to open/ }).click();
    await expect(ticket.getByLabel('Limit price')).toHaveValue('1830');
    await ticket.getByRole('button', { name: 'Close the option ticket' }).click();
  });
