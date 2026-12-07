import { describe, expect, it } from 'vitest';
import { expectStoredShape, redesignApp, refuse, trpc, type Upstream } from './harness.test-support.js';
import { REDESIGN_PREFIX } from './route.js';
import { WIDGET_SETTINGS_ROUTES } from './widget-settings.js';

const GET = '/api/identity/trpc/preferences.get';
const SET = '/api/identity/trpc/preferences.set';

// TEST values, in svc-identity's `trade.desk.settings` reply shape (packages/contracts/src/desk-settings-preferences.ts).
const DRAWING = {
  id: 'd1',
  kind: 'trendLine',
  points: [{ time: 1700000000, price: '100.5' }],
  tone: 'lime',
  locked: false,
  hidden: false,
  groupId: 'g1',
};
const VALUE = {
  orders: { spot: { timeInForce: 'IOC', sizeUnit: 'quote' }, perpetual: { timeInForce: 'ALO' } },
  chart: {
    interval: '15m',
    mode: 'bars',
    drawingSnap: true,
    logScale: false,
    gridLines: true,
    gridMode: 'vertical',
    highLow: true,
    compareName: false,
    intervalFavourites: ['1h', '4h'],
    compare: { 'BTC-USD': ['ETH-USD'] },
    drawings: { 'BTC-USD': { version: 1, drawings: [DRAWING], groups: [{ id: 'g1', name: 'TEST', hidden: true }], hiddenAll: false } },
    panels: { 'chart-2': { compare: { 'ETH-USD': ['BTC-USD', 'SOL-USD'] } } },
  },
};
const desk = (value: unknown, version = 3) => ({ namespace: 'trade.desk.settings', version, value });

/** svc-identity's preferences door over one record, compare-and-set on its version. */
function identity(start: unknown = VALUE): { upstream: Upstream; sets: Array<Record<string, unknown>> } {
  let record = desk(start);
  const sets: Array<Record<string, unknown>> = [];
  return {
    sets,
    upstream: {
      [GET]: () => trpc(record)(),
      [SET]: ({ body }) => {
        const input = body as { value: unknown; ifVersion: number };
        sets.push(body as Record<string, unknown>);
        if (input.ifVersion !== record.version) return refuse(409, { error: { message: 'preferences.version_conflict' } })();
        record = desk(input.value, record.version + 1);
        return trpc({ ...record, outcome: 'stored' })();
      },
    },
  };
}

describe('redesign widget settings, from the desk settings record', () => {
  it('GET /panel/ws/widget/settings', async () => {
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, identity().upstream);
    const body = await expectStoredShape(app, 'GET /panel/ws/widget/settings', '/panel/ws/widget/settings');
    expect(body.widgetSettings).toEqual([
      {
        widgetId: 'trade.desk.settings:chart',
        widgetType: 'WIDGET_TYPE_CHART',
        chartWidgetSettings: {
          timeInterval: { duration: 15, durationType: 'minute' },
          chartType: 'bars',
          snapToDataEnabled: true,
          yAxisScaling: 'linear',
        },
      },
    ]);
    expect(app.asked[0]).toBe(`GET ${GET}`);
  });

  it('GET /panel/ws/widget/settings with no chart settings kept is an empty list', async () => {
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, identity(null).upstream);
    const body = await expectStoredShape(app, 'GET /panel/ws/widget/settings', '/panel/ws/widget/settings');
    expect(body.widgetSettings).toEqual([]);
  });

  it('PATCH /panel/ws/widget/settings', async () => {
    const { upstream, sets } = identity();
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, upstream);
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
    const body = await expectStoredShape(app, 'PATCH /panel/ws/widget/settings', {
      url: '/panel/ws/widget/settings',
      method: 'PATCH',
      payload: { widgetSettings: sent },
    });
    expect(body.widgetSettings).toEqual(sent);
    // A read-modify-write on the version read; every other setting is kept as it was.
    expect(sets).toHaveLength(1);
    expect(sets[0]?.ifVersion).toBe(3);
    expect(String(sets[0]?.clientRequestId)).toMatch(/^desk-settings:redesign-widget:3:[0-9a-f]{16}$/);
    const written = sets[0]?.value as typeof VALUE;
    expect(written.orders).toEqual(VALUE.orders);
    expect(written.chart.compare).toEqual(VALUE.chart.compare);
    expect(written.chart).toMatchObject({ interval: '4h', mode: 'line', drawingSnap: false, logScale: true });
    // The next GET returns what the PATCH sent.
    const next = await expectStoredShape(app, 'GET /panel/ws/widget/settings', '/panel/ws/widget/settings');
    expect(next.widgetSettings).toEqual([sent]);
  });

  it('PATCH refuses a setting the desk chart cannot keep, and writes nothing', async () => {
    const { upstream, sets } = identity();
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, upstream);
    const res = await app.inject({
      method: 'PATCH',
      url: `${REDESIGN_PREFIX}/panel/ws/widget/settings`,
      payload: {
        widgetSettings: { widgetType: 'WIDGET_TYPE_CHART', chartWidgetSettings: { timeInterval: { duration: 7, durationType: 'minute' } } },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(sets).toHaveLength(0);
  });

  it('PATCH passes a version conflict through as it came', async () => {
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, {
      [GET]: trpc(desk(VALUE)),
      [SET]: refuse(409, { error: { message: 'preferences.version_conflict' } }),
    });
    const res = await app.inject({
      method: 'PATCH',
      url: `${REDESIGN_PREFIX}/panel/ws/widget/settings`,
      payload: { widgetSettings: { widgetType: 'WIDGET_TYPE_CHART', chartWidgetSettings: { chartType: 'area' } } },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: { message: 'preferences.version_conflict' } });
  });

  it('GET /panel/ws/widget/type/WIDGET_TYPE_CHART/settings', async () => {
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, identity().upstream);
    const body = await expectStoredShape(
      app,
      'GET /panel/ws/widget/type/WIDGET_TYPE_CHART/settings',
      '/panel/ws/widget/type/WIDGET_TYPE_CHART/settings',
    );
    expect(body).toMatchObject({ id: 'trade.desk.settings:chart', widgetType: 'WIDGET_TYPE_CHART', appType: 'trade.desk.settings' });
    expect(body.chartWidgetTypeSettings).toEqual({
      favoriteIntervals: { values: ['1h', '4h'] },
      snapToDataEnabled: true,
      showGrid: true,
      showGridHorizontalLines: false,
      showGridVerticalLines: true,
      showHighLowPrice: true,
      assetComparisonSettings: { showTickerMarkers: false },
      cryptoTimeInForce: 'IOC',
      cryptoAmountType: 'quote',
      futuresTimeInForce: 'ALO',
    });
  });

  it('GET /panel/ws/widget/type/WIDGET_TYPE_LADDER/settings', async () => {
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, identity().upstream);
    const body = await expectStoredShape(
      app,
      'GET /panel/ws/widget/type/WIDGET_TYPE_LADDER/settings',
      '/panel/ws/widget/type/WIDGET_TYPE_LADDER/settings',
    );
    expect(body).toMatchObject({ id: 'trade.desk.settings:orders', widgetType: 'WIDGET_TYPE_LADDER' });
    expect(body.ladderWidgetTypeSettings).toEqual({ cryptoTimeInForce: 'IOC', cryptoAmountType: 'quote', futuresTimeInForce: 'ALO' });
  });

  it('GET /panel/ws/widgets/charts/drawings', async () => {
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, identity().upstream);
    const body = await expectStoredShape(app, 'GET /panel/ws/widgets/charts/drawings', '/panel/ws/widgets/charts/drawings');
    expect(body.drawings).toEqual([{ ...DRAWING, chartId: null, symbol: 'BTC-USD', groupHidden: true, hiddenAll: false }]);
  });

  it('GET /panel/ws/widgets/charts/comparisons', async () => {
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, identity().upstream);
    const body = await expectStoredShape(app, 'GET /panel/ws/widgets/charts/comparisons', '/panel/ws/widgets/charts/comparisons');
    expect(body.assetComparisons).toEqual([
      { chartId: 'chart-2', symbol: 'ETH-USD', comparisons: ['BTC-USD', 'SOL-USD'] },
      { chartId: null, symbol: 'BTC-USD', comparisons: ['ETH-USD'] },
    ]);
  });

  it('passes a refused read through as it came', async () => {
    const app = await redesignApp(WIDGET_SETTINGS_ROUTES, { [GET]: refuse(401, { error: { message: 'auth.required' } }) });
    for (const url of [
      '/panel/ws/widget/settings',
      '/panel/ws/widgets/charts/drawings',
      '/panel/ws/widget/type/WIDGET_TYPE_LADDER/settings',
    ]) {
      const res = await app.inject({ method: 'GET', url: `${REDESIGN_PREFIX}${url}` });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: { message: 'auth.required' } });
    }
  });
});
