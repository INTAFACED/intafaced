/**
 * The redesign's widget, chart and ladder settings, drawings and comparisons (intafaced#14385), answered from the
 * account's desk settings (`trade.desk.settings`, svc-identity `preferences.get` / `preferences.set`).
 *
 * Only settings the desk keeps are answered, under the redesign's names; a setting the person has not chosen is left out,
 * as the desk record leaves it out (the screen keeps its own default). Enumerated values (an interval's unit, a chart type,
 * a time in force) are our own words, as the desk record keeps them. The `id`s name where the settings live in the
 * record (`trade.desk.settings:chart`), since the record has no id of its own.
 */
import {
  DESK_CHART_INTERVALS,
  DESK_CHART_MODES,
  DESK_SETTINGS_NAMESPACE,
  deskSettingsRequestId,
  deskSettingsValueSchema,
  type DeskChartSettings,
  type DeskDrawingDoc,
  type DeskSettingsValue,
} from '@intafaced/contracts/desk-settings-preferences';
import { z } from 'zod';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';
import { UNVERIFIED_READ, type InnerClient, type InnerRefusal } from './inner.js';
import { ok, refused, type RedesignAnswer, type RedesignRoute } from './route.js';

const CHART_TYPE = 'WIDGET_TYPE_CHART';
const LADDER_TYPE = 'WIDGET_TYPE_LADDER';
const CHART_ID = `${DESK_SETTINGS_NAMESPACE}:chart`;
const ORDERS_ID = `${DESK_SETTINGS_NAMESPACE}:orders`;

type Desk = { readonly version: number; readonly value: DeskSettingsValue };

/** The caller's desk settings record; any other record in the reply is a shape we could not verify. */
async function readDesk(inner: InnerClient): Promise<{ ok: true; desk: Desk } | InnerRefusal> {
  const r = await inner.call(IDENTITY_PREFERENCES_GET, { namespace: DESK_SETTINGS_NAMESPACE });
  if (!r.ok) return r;
  if (r.data.namespace !== DESK_SETTINGS_NAMESPACE) {
    return { ok: false, status: 502, body: { code: UNVERIFIED_READ, error: 'identity.preferences.get answered another record.' } };
  }
  return { ok: true, desk: { version: r.data.version, value: r.data.value ?? {} } };
}

type Interval = (typeof DESK_CHART_INTERVALS)[number];
const DURATION_TYPES = ['minute', 'hour', 'day', 'week'] as const;
type DurationType = (typeof DURATION_TYPES)[number];

/** Each interval the desk chart offers, as a duration and its unit. */
const INTERVAL_PARTS: Readonly<Record<Interval, { duration: number; durationType: DurationType }>> = {
  '1m': { duration: 1, durationType: 'minute' },
  '3m': { duration: 3, durationType: 'minute' },
  '5m': { duration: 5, durationType: 'minute' },
  '15m': { duration: 15, durationType: 'minute' },
  '30m': { duration: 30, durationType: 'minute' },
  '1h': { duration: 1, durationType: 'hour' },
  '2h': { duration: 2, durationType: 'hour' },
  '4h': { duration: 4, durationType: 'hour' },
  '6h': { duration: 6, durationType: 'hour' },
  '12h': { duration: 12, durationType: 'hour' },
  '1d': { duration: 1, durationType: 'day' },
  '1w': { duration: 1, durationType: 'week' },
};

function intervalOf(duration: number, durationType: DurationType): Interval | null {
  return (
    DESK_CHART_INTERVALS.find((i) => INTERVAL_PARTS[i].duration === duration && INTERVAL_PARTS[i].durationType === durationType) ?? null
  );
}

/** What a PATCH may change: the chart settings the desk record keeps, in its own words; any other field is not kept. */
const chartPatchSchema = z
  .object({
    timeInterval: z
      .object({ duration: z.number().int(), durationType: z.enum(DURATION_TYPES) })
      .passthrough()
      .optional(),
    chartType: z.enum(DESK_CHART_MODES).optional(),
    snapToDataEnabled: z.boolean().optional(),
    yAxisScaling: z.enum(['log', 'linear']).optional(),
  })
  .passthrough();
const widgetPatchSchema = z.object({ widgetType: z.literal(CHART_TYPE), chartWidgetSettings: chartPatchSchema }).passthrough();
const patchBodySchema = z.union([
  z
    .object({ widgetSettings: widgetPatchSchema })
    .passthrough()
    .transform((b) => b.widgetSettings),
  widgetPatchSchema,
]);

/** One chart widget's settings, from the desk chart's shared settings. */
function chartWidgetSettings(chart: DeskChartSettings): Record<string, unknown> {
  return {
    timeInterval: chart.interval === undefined ? undefined : INTERVAL_PARTS[chart.interval],
    chartType: chart.mode,
    snapToDataEnabled: chart.drawingSnap,
    yAxisScaling: chart.logScale === undefined ? undefined : chart.logScale ? 'log' : 'linear',
  };
}

function chartWidget(value: DeskSettingsValue): Record<string, unknown> {
  return { widgetId: CHART_ID, widgetType: CHART_TYPE, chartWidgetSettings: chartWidgetSettings(value.chart ?? {}) };
}

/** The chart settings every desk chart shares, under the redesign's chart-type names. */
function chartTypeSettings(value: DeskSettingsValue): Record<string, unknown> {
  const c = value.chart ?? {};
  const grid = c.gridMode;
  const kinds = c.orderKinds ?? {};
  return {
    favoriteIntervals: c.intervalFavourites === undefined ? undefined : { values: c.intervalFavourites },
    snapToDataEnabled: c.drawingSnap,
    showIndicatorMarkers: c.studyMarkers,
    showIndicatorLineMarkers: c.studyLastLine,
    showIndicatorRibbonMarkers: c.studyLastLabel,
    showSymbolMarkers: c.mainMarkers,
    showSymbolLineMarkers: c.mainPriceLine,
    showSymbolRibbonMarkers: c.mainPriceLabel,
    showSymbolTickerMarkers: c.mainName,
    showGrid: c.gridLines,
    showGridHorizontalLines: grid === undefined ? undefined : grid !== 'vertical',
    showGridVerticalLines: grid === undefined ? undefined : grid !== 'horizontal',
    snapCrosshairToPriceEnabled: c.snap,
    zoom: c.zoom,
    snapCrosshairToPrice: c.snapTo,
    showHighLowPrice: c.highLow,
    tradeFromChart: c.orderButton,
    showOpenOrders: c.openOrders,
    showOpenMarketOrders: kinds.market,
    showOpenLimitOrders: kinds.limit,
    showOpenStopMarketOrders: kinds.stopMarket,
    showOpenStopLimitOrders: kinds.stopLimit,
    showOpenTrailingStopOrders: kinds.trailingStop,
    showOpenPositionsEnabled: c.openPositions,
    showOpenPositions: c.pnlUnit,
    assetComparisonSettings: [c.compareMarkers, c.comparePriceLine, c.comparePriceLabel, c.compareName].some((v) => v !== undefined)
      ? {
          showMarkers: c.compareMarkers,
          showLineMarkers: c.comparePriceLine,
          showRibbonMarkers: c.comparePriceLabel,
          showTickerMarkers: c.compareName,
        }
      : undefined,
    topDisplaySettings: c.showChange === undefined ? undefined : { showChange: c.showChange },
    showAlerts: c.alertLevels,
    stackLabelsEnabled: c.stackLabels,
    ...orderDefaults(value),
  };
}

/** The order defaults a ticket starts on: spot is the redesign's crypto, perpetuals its futures. */
function orderDefaults(value: DeskSettingsValue): Record<string, unknown> {
  return {
    cryptoTimeInForce: value.orders?.spot?.timeInForce,
    cryptoAmountType: value.orders?.spot?.sizeUnit,
    futuresTimeInForce: value.orders?.perpetual?.timeInForce,
  };
}

/** Every chart's own settings first (by chart id), then the shared ones, each per market. */
function perChart<T>(
  chart: DeskChartSettings | undefined,
  pick: (c: Pick<DeskChartSettings, 'compare' | 'drawings'>) => Record<string, T> | undefined,
) {
  const out: Array<{ chartId: string | null; symbol: string; item: T }> = [];
  for (const [chartId, panel] of Object.entries(chart?.panels ?? {})) {
    for (const [symbol, item] of Object.entries(pick(panel) ?? {})) out.push({ chartId, symbol, item });
  }
  for (const [symbol, item] of Object.entries(pick(chart ?? {}) ?? {})) out.push({ chartId: null, symbol, item });
  return out;
}

const badRequest = (error: string): RedesignAnswer => ({ status: 400, body: { code: 'edge.redesign_widget_settings_unkept', error } });

/** The desk chart's settings with what a PATCH sent; every other setting kept as read. */
function patchChart(chart: DeskChartSettings, sent: z.output<typeof chartPatchSchema>): DeskChartSettings | string {
  const next: DeskChartSettings = { ...chart };
  if (sent.timeInterval) {
    const interval = intervalOf(sent.timeInterval.duration, sent.timeInterval.durationType);
    if (!interval) return 'timeInterval is not one the desk chart offers.';
    next.interval = interval;
  }
  if (sent.chartType !== undefined) next.mode = sent.chartType;
  if (sent.snapToDataEnabled !== undefined) next.drawingSnap = sent.snapToDataEnabled;
  if (sent.yAxisScaling !== undefined) next.logScale = sent.yAxisScaling === 'log';
  return next;
}

async function patchWidget(ctx: Parameters<RedesignRoute['answer']>[0]): Promise<RedesignAnswer> {
  const sent = patchBodySchema.safeParse(ctx.body);
  if (!sent.success) return badRequest('Only a chart widget’s interval, chart type, snap and scale are kept, in our own words.');
  const read = await readDesk(ctx.inner);
  if (!read.ok) return refused(read);
  const chart = patchChart(read.desk.value.chart ?? {}, sent.data.chartWidgetSettings);
  if (typeof chart === 'string') return badRequest(chart);
  const value = deskSettingsValueSchema.parse({ ...read.desk.value, chart });
  // Receipts are kept per person by svc-identity, so the key names the version read and the value written.
  const written = await ctx.inner.call(IDENTITY_PREFERENCES_SET, {
    namespace: DESK_SETTINGS_NAMESPACE,
    value,
    ifVersion: read.desk.version,
    clientRequestId: deskSettingsRequestId('redesign-widget', read.desk.version, value),
  });
  if (!written.ok) return refused(written);
  if (written.data.namespace !== DESK_SETTINGS_NAMESPACE) {
    return refused({ ok: false, status: 502, body: { code: UNVERIFIED_READ, error: 'identity.preferences.set answered another record.' } });
  }
  return ok({ widgetSettings: chartWidget(written.data.value ?? {}) });
}

const withDesk =
  (build: (value: DeskSettingsValue) => Record<string, unknown>) =>
  async (ctx: Parameters<RedesignRoute['answer']>[0]): Promise<RedesignAnswer> => {
    const read = await readDesk(ctx.inner);
    return read.ok ? ok(build(read.desk.value)) : refused(read);
  };

export const WIDGET_SETTINGS_ROUTES: readonly RedesignRoute[] = [
  {
    key: 'GET /panel/ws/widget/settings',
    answer: withDesk((value) => ({ widgetSettings: value.chart ? [chartWidget(value)] : [] })),
  },
  { key: 'PATCH /panel/ws/widget/settings', answer: patchWidget },
  {
    key: 'GET /panel/ws/widget/type/WIDGET_TYPE_CHART/settings',
    answer: withDesk((value) => ({
      id: CHART_ID,
      widgetType: CHART_TYPE,
      chartWidgetTypeSettings: chartTypeSettings(value),
      appType: DESK_SETTINGS_NAMESPACE,
    })),
  },
  {
    key: 'GET /panel/ws/widget/type/WIDGET_TYPE_LADDER/settings',
    answer: withDesk((value) => ({
      id: ORDERS_ID,
      widgetType: LADDER_TYPE,
      appType: DESK_SETTINGS_NAMESPACE,
      ladderWidgetTypeSettings: orderDefaults(value),
    })),
  },
  {
    key: 'GET /panel/ws/widgets/charts/drawings',
    answer: withDesk((value) => ({
      drawings: perChart<DeskDrawingDoc>(value.chart, (c) => c.drawings).flatMap(({ chartId, symbol, item }) =>
        item.drawings.map((drawing) => ({
          ...drawing,
          chartId,
          symbol,
          groupHidden: item.groups.find((g) => g.id === drawing.groupId)?.hidden ?? false,
          hiddenAll: item.hiddenAll,
        })),
      ),
    })),
  },
  {
    key: 'GET /panel/ws/widgets/charts/comparisons',
    answer: withDesk((value) => ({
      assetComparisons: perChart<string[]>(value.chart, (c) => c.compare).map(({ chartId, symbol, item }) => ({
        chartId,
        symbol,
        comparisons: item,
      })),
    })),
  },
];
