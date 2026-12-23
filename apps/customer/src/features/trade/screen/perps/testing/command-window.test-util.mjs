import { expect } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, routeChartMarkets, routeOwnerSignedReview } from './desk-fit.test-util.mjs';

const SENDS = /\/venue\/(orders|actions|cancel|submit)|price-alerts|exchange/;
const shots = process.env.PERPS_FIT_SHOTS;
export const picture = (page, name) => (shots ? page.screenshot({ path: `${shots}/ctrl-k-${name}.png` }) : null);

const UNPUBLISHED = Object.fromEntries(['high', 'low', 'baseVolume', 'bid', 'ask', 'spread'].map((name) => [name, null]));
const DAY_FIGURES = {
  'BTC-PERP': { last: '58847', open: '59907', change: '-1060', changePct: '-0.0177', quoteVolume: '2845123456.7' },
  'ETH-PERP': { last: '1658.9', open: '1689.5', change: '-30.6', changePct: '-0.0181', quoteVolume: '912345678.9' },
};
export async function venueAnswers(page, now) {
  await venuePublishes(page);
  await routeOwnerSignedReview(page, now);
}
export async function venuePublishes(page) {
  await routeChartMarkets(page);
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const { status, json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    const value = json.value.map((market) => ({ ...market, triggerSources: ['mark'] }));
    return route.fulfill({ status, json: { ...json, value } });
  });
  await page.route(/\/api\/v1\/venue\/protections(\?|$)/, (route) => route.fulfill({ json: { protections: [] } }));
  await page.route(/\/api\/v1\/venue\/chart-candles\?.*limit=24(&|$)/, (route) => {
    const day = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    return day ? route.fulfill({ status: day.status, json: { depth: 720, ...day.json } }) : route.fallback();
  });
  await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) => {
    const { json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    const value = { ...json.value };
    for (const [symbol, figures] of Object.entries(DAY_FIGURES)) value[symbol] = { symbol, ...UNPUBLISHED, ...figures };
    return route.fulfill({ json: { ...json, value } });
  });
}

export async function openWindow(page, { width = 1440, height = 900, answers = venueAnswers } = {}) {
  const sent = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET' && SENDS.test(request.url()) && !/review|preview|prepare|quote/.test(request.url()))
      sent.push(request.url());
  });
  await openDesk(page, width, height, () => answers(page));
  await expect(page.getByTestId('perps-ticket')).toBeVisible();
  await page.keyboard.press('Control+k');
  const input = page.locator('.finder-dialog input[name=global-search]');
  await expect(input).toBeFocused();
  return { input, sent, rows: page.locator('.finder-dialog .finder-results [role=option]') };
}
export const row = (page, name) => page.locator('.finder-dialog .finder-results').getByRole('option', { name, exact: true });
