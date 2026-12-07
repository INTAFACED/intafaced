// World: book, restart
import { test, expect } from './journey.mjs';
import { api } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { venueForThisFile } from './venue.mjs';
import { utcDay } from './clock.mjs';
import STORED from '../../../../services/svc-edge/src/redesign/stored-shapes.json' with { type: 'json' };
import NO_COUNTERPART from '../../../../services/svc-edge/src/redesign/no-counterpart.json' with { type: 'json' };

// The redesign's front end calls these routes and, in its own
// package, gets a stored answer; our real back end answers each at `/api/redesign` + its path. One test per route calls
// it through Edge as a signed-in, verified TEST person and checks the answer against the stored answer's shape
// (`services/svc-edge/src/redesign/stored-shapes.json`, names and types only): the same status, every stored top-level
// field present with the same JSON type. A field our venue has no value for may answer null only where
// `no-counterpart.json` names it, with why. Nothing here places an order or moves money.

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** What differs from the stored shape, one line each (`services/svc-edge/src/redesign/stored-shape.ts`, the same rule). */
function mismatches(key, status, body) {
  const shape = STORED[key];
  const out = [];
  if (status !== shape.status) out.push(`status ${status}, stored ${shape.status}`);
  if (typeOf(body) !== 'object') return [...out, `body is ${typeOf(body)}, not an object`];
  for (const [field, type] of Object.entries(shape.fields ?? {})) {
    if (!(field in body)) out.push(`${field}: missing (stored ${type})`);
    else if (body[field] === null && field in (NO_COUNTERPART[key] ?? {})) continue;
    else if (typeOf(body[field]) !== type) out.push(`${field}: ${typeOf(body[field])}, stored ${type}`);
  }
  return out;
}

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

/** @type {Awaited<ReturnType<typeof api>>} */
let client;
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  const who = await signUp(page, 'redesign');
  await verify(page, who);
  await page.close();
  client = await api(who);
});

const today = () => utcDay(Date.now());

/** The first id a listing route answers, read through the same door. */
async function firstId(path, fallback) {
  const { body } = await client.get(`/api/redesign${path}`);
  const id = body?.results?.[0]?.id;
  return typeof id === 'string' ? id : fallback;
}

/** Each stored route and the URL this test calls it at; `{x}` filled with the caller's own or a listed id. */
const CALLS = {
  'GET /panel/ws/widget/settings': () => '/panel/ws/widget/settings',
  'GET /panel/ws/widget/type/WIDGET_TYPE_CHART/settings': () => '/panel/ws/widget/type/WIDGET_TYPE_CHART/settings',
  'GET /panel/ws/widget/type/WIDGET_TYPE_LADDER/settings': () => '/panel/ws/widget/type/WIDGET_TYPE_LADDER/settings',
  'GET /panel/ws/widgets/charts/drawings': () => '/panel/ws/widgets/charts/drawings',
  'GET /panel/ws/widgets/charts/comparisons': () => '/panel/ws/widgets/charts/comparisons',
  'GET /options/positions': () => '/options/positions/',
  'GET /options/aggregate_positions': () => '/options/aggregate_positions/',
  'GET /options/aggregate_positions/strategy': () => '/options/aggregate_positions/strategy/',
  'GET /options/orders': () => '/options/orders/',
  'GET /options/option_settings/{x}': () => `/options/option_settings/${client.userId}/`,
  'GET /accounts/{x}/options_buying_power': () => `/accounts/${client.userId}/options_buying_power/`,
  'GET /options/chains': () => '/options/chains/',
  'GET /options/instruments': () => '/options/instruments/',
  'GET /marketdata/options': () => '/marketdata/options/',
  'GET /marketdata/options/chains/stats/v1/{x}': () => '/marketdata/options/chains/stats/v1/BTC/',
  'GET /options-product/simulated-returns/interest-rate-intervals': () => '/options-product/simulated-returns/interest-rate-intervals',
  'GET /options/should_show_options_upgrade_on_sdp': () => '/options/should_show_options_upgrade_on_sdp/',
  'GET /instruments': () => '/instruments/',
  'GET /instruments/{x}/shorting': async () => `/instruments/${await firstId('/instruments/', 'BTC-USDC')}/shorting/`,
  'GET /instruments/{x}/v2/warnings': async () => `/instruments/${await firstId('/instruments/', 'BTC-USDC')}/v2/warnings`,
  'GET /marketdata/quotes': () => '/marketdata/quotes/',
  'GET /marketdata/token/v1': () => '/marketdata/token/v1/',
  'GET /marketdata/fundamentals/{x}': async () => `/marketdata/fundamentals/${await firstId('/instruments/', 'BTC-USDC')}/`,
  'GET /marketdata/earnings': () => '/marketdata/earnings/',
  'GET /marketdata/equities/ssr/v1': () => '/marketdata/equities/ssr/v1',
  'GET /marketdata/halts': () => '/marketdata/halts/',
  'GET /markets/XNYS/hours/{x}': () => `/markets/XNYS/hours/${today()}/`,
  'GET /books/v1/futures_account_eligibility/{x}': () => `/books/v1/futures_account_eligibility/${client.userId}/`,
  'GET /futures/{x}/futures_buying_power': () => `/futures/${client.userId}/futures_buying_power/`,
  'GET /mktdata/v1/futures/contracts': () => '/mktdata/v1/futures/contracts',
  'GET /mktdata/v1/futures/products': () => '/mktdata/v1/futures/products',
  'GET /mktdata/v1/futures/margin_requirement': () => '/mktdata/v1/futures/margin_requirement',
  'GET /mktdata/v1/futures/trading_sessions/{x}/{x}': async () =>
    `/mktdata/v1/futures/trading_sessions/${await firstId('/mktdata/v1/futures/contracts', 'BTC-PERP')}/${today()}`,
  'GET /ws/account/futures': () => '/ws/account/futures',
  'GET /orders/order_checks/presubmit_data': () => '/orders/order_checks/presubmit_data/',
  'GET /orders/calculate_expiration': () => '/orders/calculate_expiration/',
  'GET /orderbus/ws/orders/recent': () => '/orderbus/ws/orders/recent',
  'GET /sms/margin/{x}/intraday_buying_power_state': () => `/sms/margin/${client.userId}/intraday_buying_power_state`,
  'GET /sms/margin/{x}/buying_power_impact': () => `/sms/margin/${client.userId}/buying_power_impact`,
  'GET /margin/{x}/eligibility': () => `/margin/${client.userId}/eligibility/`,
  'GET /margin/{x}/upgrade_restrictions': () => `/margin/${client.userId}/upgrade_restrictions/`,
};

test('every stored route has a call here', () => {
  expect(Object.keys(CALLS).concat('PATCH /panel/ws/widget/settings').sort()).toEqual(Object.keys(STORED).sort());
});

for (const [key, url] of Object.entries(CALLS)) {
  test(`redesign route ${key} answers in its stored shape`, async () => {
    const { status, body } = await client.get(`/api/redesign${await url()}`);
    expect(mismatches(key, status, body), JSON.stringify(body).slice(0, 600)).toEqual([]);
  });
}

test('redesign route PATCH /panel/ws/widget/settings answers in its stored shape, and the next GET returns what it sent', async () => {
  const sent = {
    widgetId: 'trade.desk.settings:chart',
    widgetType: 'WIDGET_TYPE_CHART',
    chartWidgetSettings: {
      timeInterval: { duration: 4, durationType: 'hour' },
      chartType: 'line',
      snapToDataEnabled: false,
      yAxisScaling: 'log',
    },
  };
  const { status, body } = await client.patch('/api/redesign/panel/ws/widget/settings', { widgetSettings: sent });
  expect(mismatches('PATCH /panel/ws/widget/settings', status, body), JSON.stringify(body).slice(0, 600)).toEqual([]);
  expect(body.widgetSettings).toEqual(sent);
  const next = await client.get('/api/redesign/panel/ws/widget/settings');
  expect(mismatches('GET /panel/ws/widget/settings', next.status, next.body)).toEqual([]);
  expect(next.body.widgetSettings).toContainEqual(sent);
});
