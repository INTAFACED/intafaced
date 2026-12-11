import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { testChain } from '../../options/fixtures.ts';
import { OPTIONS_CATALOGUE, OPTIONS_POLICY } from '../../../../../../tests/demo-world/options.mjs';
import { connectDeskWallet, node, showPart } from './desk-fit.test-util.mjs';

export { OPTIONS_CATALOGUE, OPTIONS_POLICY };

const PAPER_CALL_PREVIEW = {
  symbol: 'TEST-BTC-25DEC26-60000-C',
  side: 'buy',
  type: 'limit',
  amount: '1',
  price: '1890',
  stopPrice: null,
  timeInForce: 'GTC',
  holdAsset: 'USDT',
  holdAmount: '0',
  protectionPrice: null,
  estimatedFee: '0',
  feeAsset: 'USDT',
  feeBps: 0,
  feeRole: 'maker',
  orderable: true,
  refusals: [],
};

export async function openOptionChain(page, width, height) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.route(/\/api\/v1\/markets(\?|$)/, (route) => route.fulfill({ json: testChain }));
  await page.route(/\/options\.policy(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_POLICY } } }));
  await page.route(/\/options\.catalogue(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_CATALOGUE } } }));
  await page.route(/\/api\/v1\/ohlcv\/TEST-BTC-/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/orders\/preview(\?|$)/, (route) => route.fulfill({ json: PAPER_CALL_PREVIEW }));
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
  if (width < 1024) await showPart(page, 'Options');
  return page.getByTestId('perps-option-chain');
}

export const hitAtMiddle = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return hit === el || el.contains(hit) ? 'itself' : `${hit?.tagName.toLowerCase()} ${hit?.textContent.trim().slice(0, 30)}`;
  });
