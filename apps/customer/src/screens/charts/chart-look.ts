/**
 * How a chart is drawn beyond its nine switches (the redesign's Chart pages): crosshair snap and its target, the
 * zoom anchor, gridline directions, high and low markers, the price line, price label and name of the main market, of
 * compared markets and of indicators, open-order lines by kind, the open position's result unit, stacked labels, and
 * which parts of a candle are drawn. Held with the account in the desk settings record (`trade.desk.settings` `chart`);
 * the perp desk's chart and the chart workbench both draw them, read through `ChartLookContext`. Every other chart (the
 * spot desk, the futures desk, pools) reads the default, which draws them as a person who never chose sees them.
 *
 * Only the chart's library options and line lists are made here; colours stay the app's own role tokens.
 */
import { createContext } from 'react';
import { DESK_CHART_ORDER_KINDS, type DeskChartLook, type DeskSettingsValue } from '@intafaced/contracts/desk-settings-preferences';
import type { Candle } from '../../data/types';
import { parseAmount } from '../../shared/money';

export type SnapTarget = NonNullable<DeskChartLook['snapTo']>;
export type GridMode = NonNullable<DeskChartLook['gridMode']>;
export type ZoomAnchor = NonNullable<DeskChartLook['zoom']>;
export type PnlUnit = NonNullable<DeskChartLook['pnlUnit']>;
export type OrderKind = (typeof DESK_CHART_ORDER_KINDS)[number];
export const ORDER_KINDS = DESK_CHART_ORDER_KINDS;

export type DeskChartMode = NonNullable<DeskChartLook['mode']>;
export type ChartColour = NonNullable<DeskChartLook['lineColour']>;
export type BarColour = NonNullable<DeskChartLook['barColour']>;

export interface ChartLook {
  /** The perp desk chart's type; the full chart keeps its own style control. */
  mode: DeskChartMode;
  lineColour: ChartColour;
  areaColour: ChartColour;
  barColour: BarColour;
  zoom: ZoomAnchor;
  snap: boolean;
  snapTo: SnapTarget;
  gridMode: GridMode;
  highLow: boolean;
  mainMarkers: boolean;
  mainPriceLine: boolean;
  mainPriceLabel: boolean;
  mainName: boolean;
  countdown: boolean;
  compareMarkers: boolean;
  comparePriceLine: boolean;
  comparePriceLabel: boolean;
  compareName: boolean;
  studyMarkers: boolean;
  studyLastLine: boolean;
  studyLastLabel: boolean;
  openOrders: boolean;
  orderKinds: Record<OrderKind, boolean>;
  openPositions: boolean;
  pnlUnit: PnlUnit;
  stackLabels: boolean;
  candleBody: boolean;
  candleBorder: boolean;
  candleWick: boolean;
}

/** What a person who never chose sees. */
export const DEFAULT_CHART_LOOK: ChartLook = {
  mode: 'candles',
  lineColour: 'lime',
  areaColour: 'lime',
  barColour: 'updown',
  zoom: 'cursor',
  snap: false,
  snapTo: 'open',
  gridMode: 'both',
  highLow: false,
  mainMarkers: true,
  mainPriceLine: true,
  mainPriceLabel: true,
  mainName: false,
  countdown: false,
  compareMarkers: true,
  comparePriceLine: false,
  comparePriceLabel: true,
  compareName: true,
  studyMarkers: false,
  studyLastLine: false,
  studyLastLabel: false,
  openOrders: true,
  orderKinds: { market: true, limit: true, stopMarket: true, stopLimit: true, trailingStop: true },
  openPositions: true,
  pnlUnit: 'amount',
  stackLabels: true,
  candleBody: true,
  candleBorder: false,
  candleWick: true,
};

export type ChartLookKey = Exclude<keyof ChartLook, 'orderKinds'>;
const FLAT_KEYS = (Object.keys(DEFAULT_CHART_LOOK) as (keyof ChartLook)[]).filter((key): key is ChartLookKey => key !== 'orderKinds');

/** The look the account keeps: each setting it holds, else the default. */
export function chartLookOf(value: DeskSettingsValue): ChartLook {
  const chart = value.chart ?? {};
  const out: ChartLook = { ...DEFAULT_CHART_LOOK, orderKinds: { ...DEFAULT_CHART_LOOK.orderKinds } };
  const flat: Record<ChartLookKey, unknown> = out;
  for (const key of FLAT_KEYS) {
    const held = chart[key];
    if (held !== undefined) flat[key] = held;
  }
  for (const kind of ORDER_KINDS) {
    const held = chart.orderKinds?.[kind];
    if (held !== undefined) out.orderKinds[kind] = held;
  }
  return out;
}

/** The record with these settings set; every other field kept as read. */
export function withChartLook(
  value: DeskSettingsValue,
  patch: Partial<Omit<ChartLook, 'orderKinds'>> & { orderKinds?: Partial<Record<OrderKind, boolean>> },
): DeskSettingsValue {
  const { orderKinds, ...flat } = patch;
  const chart = { ...value.chart, ...flat };
  if (orderKinds) chart.orderKinds = { ...value.chart?.orderKinds, ...orderKinds };
  return { ...value, chart };
}

/** The record with these settings back to their defaults (forgotten, so a later default change reaches the person). */
export function withoutChartLook(value: DeskSettingsValue, keys: readonly (keyof ChartLook)[]): DeskSettingsValue {
  const chart: Record<string, unknown> = { ...value.chart };
  for (const key of keys) delete chart[key];
  return { ...value, chart: chart as DeskSettingsValue['chart'] };
}

/** What every chart that knows no account reads: the default. The perp desk and the workbench provide the account's. */
export const ChartLookContext = createContext<ChartLook>(DEFAULT_CHART_LOOK);

/** The library's crosshair modes: 0 free, 1 snapped to the close, 3 snapped to the nearest of the bar's four prices. */
const FREE = 0;
const MAGNET_CLOSE = 1;
const MAGNET_OHLC = 3;

/**
 * The crosshair mode the library draws. Snapping to the open, the high or the low is done by the chart itself
 * (`useCrosshairSnap`): the library is left free and the crosshair is set on the bar's price after each move. A line
 * series has only its close, so every target snaps to it there.
 */
export function crosshairModeOf(look: ChartLook, series: 'bars' | 'line'): number {
  if (!look.snap) return FREE;
  if (series === 'line') return MAGNET_CLOSE;
  if (look.snapTo === 'close') return MAGNET_CLOSE;
  if (look.snapTo === 'ohlc') return MAGNET_OHLC;
  return FREE;
}

/** The bar price the chart sets the crosshair on itself, or null when the library snaps (or nothing snaps). */
export function ownSnapOf(look: ChartLook, series: 'bars' | 'line'): 'open' | 'high' | 'low' | null {
  if (!look.snap || series === 'line') return null;
  return look.snapTo === 'open' || look.snapTo === 'high' || look.snapTo === 'low' ? look.snapTo : null;
}

/**
 * The chart's options for these settings, applied in place: the crosshair, the gridlines by direction (only while the
 * chart's gridlines switch is on) and what a zoom keeps in place.
 */
export function chartLookOptions(look: ChartLook, gridLines: boolean, series: 'bars' | 'line'): Record<string, unknown> {
  return {
    crosshair: { mode: crosshairModeOf(look, series) },
    grid: {
      vertLines: { visible: gridLines && look.gridMode !== 'horizontal' },
      horzLines: { visible: gridLines && look.gridMode !== 'vertical' },
    },
    timeScale: { rightBarStaysOnScroll: look.zoom === 'right' },
  };
}

/** The app's role token behind each colour a chart type can be drawn in. */
const CHART_COLOUR_TOKEN: Readonly<Record<ChartColour, string>> = {
  lime: '--if-lime',
  white: '--if-fg',
  amber: '--if-ma-1',
  pink: '--if-ma-2',
  cyan: '--if-ma-3',
};

/** The token the desk's chart type is drawn in, or null for its up and down pair (candles always, bars by default). */
export function chartColourToken(look: ChartLook): string | null {
  if (look.mode === 'line') return CHART_COLOUR_TOKEN[look.lineColour];
  if (look.mode === 'area') return CHART_COLOUR_TOKEN[look.areaColour];
  if (look.mode === 'bars' && look.barColour !== 'updown') return CHART_COLOUR_TOKEN[look.barColour];
  return null;
}

/** A colour the library draws as nothing: a candle whose body is off keeps its border and wick. */
const NO_FILL = 'transparent';

/**
 * The main series' options for these settings: its price line, its last-price label and its name on that label; for
 * candles, which of body, border and wick are drawn, in the given up and down colours (the app's own tokens).
 */
export function mainSeriesLook(look: ChartLook, name: string, candles: { up: string; down: string } | null): Record<string, unknown> {
  const shown = look.mainMarkers;
  const options: Record<string, unknown> = {
    priceLineVisible: shown && look.mainPriceLine,
    lastValueVisible: shown && look.mainPriceLabel,
    title: shown && look.mainName ? name : '',
  };
  if (candles) {
    options.upColor = look.candleBody ? candles.up : NO_FILL;
    options.downColor = look.candleBody ? candles.down : NO_FILL;
    options.borderVisible = look.candleBorder;
    options.borderUpColor = candles.up;
    options.borderDownColor = candles.down;
    options.wickVisible = look.candleWick;
  }
  return options;
}

/** Whether the countdown to the next candle is drawn: it sits under the main market's price label, so only with it. */
export const showsCountdown = (look: ChartLook): boolean => look.countdown && look.mainMarkers && look.mainPriceLabel;

/** A compared market's line: its price line, its last-price label and its name. */
export function compareSeriesLook(look: ChartLook, symbol: string): Record<string, unknown> {
  const shown = look.compareMarkers;
  return {
    priceLineVisible: shown && look.comparePriceLine,
    lastValueVisible: shown && look.comparePriceLabel,
    title: shown && look.compareName ? symbol : '',
  };
}

/** An indicator's series: its last-value line and label. */
export function studySeriesLook(look: ChartLook): { priceLineVisible: boolean; lastValueVisible: boolean } {
  const shown = look.studyMarkers;
  return { priceLineVisible: shown && look.studyLastLine, lastValueVisible: shown && look.studyLastLabel };
}

/** The highest high and lowest low of the bars, as decimals, or null with no bars. */
export function highLowOf(candles: readonly Candle[]): { high: string; low: string } | null {
  let high: bigint | null = null;
  let low: bigint | null = null;
  let highText = '';
  let lowText = '';
  for (const bar of candles) {
    const h = parseAmount(bar.h);
    const l = parseAmount(bar.l);
    if (high === null || h > high) {
      high = h;
      highText = bar.h;
    }
    if (low === null || l < low) {
      low = l;
      lowText = bar.l;
    }
  }
  return high === null ? null : { high: highText, low: lowText };
}

/**
 * An open order's kind as the chart's order-line settings name it: a trigger order is a stop (market or limit by what
 * it sends when triggered), a trailing stop is its own kind, anything else is its type.
 */
export function orderKindOf(order: { type: string; trigger?: { role: string } | null }): OrderKind {
  const type = order.type.toLowerCase();
  if (/trail/.test(type) || /trail/.test(order.trigger?.role ?? '')) return 'trailingStop';
  if (order.trigger || /stop|take_profit|trigger/.test(type)) return /limit/.test(type) ? 'stopLimit' : 'stopMarket';
  return type === 'market' ? 'market' : 'limit';
}

/** Whether an open order of this kind is drawn on the chart. */
export const drawsOrderKind = (look: ChartLook, kind: OrderKind): boolean => look.openOrders && look.orderKinds[kind];

/**
 * An open position's result as a percent of its entry value (entry price × size), to two places, signed; null when the
 * entry value is zero or a figure is missing.
 */
export function pnlPercentOf(result: string | null, entryPrice: string, size: string): string | null {
  if (result === null) return null;
  const entry = (parseAmount(entryPrice) * parseAmount(size.replace(/^-/, ''))) / parseAmount('1');
  if (entry === 0n) return null;
  const bp = (parseAmount(result) * 1_000_000n) / entry;
  const abs = bp < 0n ? -bp : bp;
  const rounded = (abs + 50n) / 100n;
  return `${bp < 0n ? '-' : ''}${rounded / 100n}.${(rounded % 100n).toString().padStart(2, '0')}`;
}
