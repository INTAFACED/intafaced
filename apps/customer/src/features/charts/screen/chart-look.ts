import { createContext } from 'react';
import {
  DESK_CANDLE_COLOURS,
  DESK_CANDLE_PARTS,
  DESK_CHART_ORDER_KINDS,
  type DeskChartLook,
  type DeskSettingsValue,
} from '@intafaced/contracts/desk-settings-preferences';
import type { Candle } from '../../../data/types';
import { parseAmount } from '../../../shared/money';

export type SnapTarget = NonNullable<DeskChartLook['snapTo']>;
type GridMode = NonNullable<DeskChartLook['gridMode']>;
type ZoomAnchor = NonNullable<DeskChartLook['zoom']>;
export type PnlUnit = NonNullable<DeskChartLook['pnlUnit']>;
export type OrderKind = (typeof DESK_CHART_ORDER_KINDS)[number];
export const ORDER_KINDS = DESK_CHART_ORDER_KINDS;

export type DeskChartMode = NonNullable<DeskChartLook['mode']>;
type ChartColour = NonNullable<DeskChartLook['lineColour']>;
type BarColour = NonNullable<DeskChartLook['barColour']>;
export type CandleColour = (typeof DESK_CANDLE_COLOURS)[number];
export type CandlePart = (typeof DESK_CANDLE_PARTS)[number];
export const CANDLE_COLOURS = DESK_CANDLE_COLOURS;
const CANDLE_PARTS = DESK_CANDLE_PARTS;
interface CandlePair {
  up: CandleColour;
  down: CandleColour;
}

export interface ChartLook {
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
  optionOrders: boolean;
  optionPositions: boolean;
  pnlUnit: PnlUnit;
  stackLabels: boolean;
  candleBody: boolean;
  candleBorder: boolean;
  candleWick: boolean;
  candleColours: Record<CandlePart, CandlePair>;
}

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
  compareName: false,
  studyMarkers: false,
  studyLastLine: false,
  studyLastLabel: false,
  openOrders: true,
  orderKinds: { market: true, limit: true, stopMarket: true, stopLimit: true, trailingStop: true },
  openPositions: true,
  optionOrders: true,
  optionPositions: true,
  pnlUnit: 'amount',
  stackLabels: true,
  candleBody: true,
  candleBorder: true,
  candleWick: true,
  candleColours: {
    body: { up: 'up', down: 'down' },
    border: { up: 'up', down: 'down' },
    wick: { up: 'up', down: 'down' },
    other: { up: 'up', down: 'down' },
  },
};

export const DESKTOP_CHART_LOOK: ChartLook = { ...DEFAULT_CHART_LOOK, countdown: true };

type ChartLookKey = Exclude<keyof ChartLook, 'orderKinds' | 'candleColours'>;
const FLAT_KEYS = (Object.keys(DEFAULT_CHART_LOOK) as (keyof ChartLook)[]).filter(
  (key): key is ChartLookKey => key !== 'orderKinds' && key !== 'candleColours',
);

export function chartLookOf(value: DeskSettingsValue, defaults: ChartLook = DEFAULT_CHART_LOOK): ChartLook {
  const chart = value.chart ?? {};
  const out: ChartLook = { ...defaults, orderKinds: { ...DEFAULT_CHART_LOOK.orderKinds } };
  const flat: Record<ChartLookKey, unknown> = out;
  for (const key of FLAT_KEYS) {
    const held = chart[key];
    if (held !== undefined) flat[key] = held;
  }
  for (const kind of ORDER_KINDS) {
    const held = chart.orderKinds?.[kind];
    if (held !== undefined) out.orderKinds[kind] = held;
  }
  out.candleColours = candleColoursOf(chart.candleColours);
  return out;
}

function candleColoursOf(held: DeskChartLook['candleColours']): Record<CandlePart, CandlePair> {
  const out = { ...DEFAULT_CHART_LOOK.candleColours };
  for (const part of CANDLE_PARTS) {
    const pair = { ...out[part], ...held?.[part] };
    if (pair.up !== pair.down) out[part] = pair;
  }
  return out;
}

export function withChartLook(
  value: DeskSettingsValue,
  patch: Partial<Omit<ChartLook, 'orderKinds' | 'candleColours'>> & {
    orderKinds?: Partial<Record<OrderKind, boolean>>;
    candleColours?: DeskChartLook['candleColours'];
  },
): DeskSettingsValue {
  const { orderKinds, ...flat } = patch;
  const chart = { ...value.chart, ...flat };
  if (orderKinds) chart.orderKinds = { ...value.chart?.orderKinds, ...orderKinds };
  return { ...value, chart };
}

export function withoutChartLook(value: DeskSettingsValue, keys: readonly (keyof ChartLook)[]): DeskSettingsValue {
  const chart: Record<string, unknown> = { ...value.chart };
  for (const key of keys) delete chart[key];
  return { ...value, chart: chart as DeskSettingsValue['chart'] };
}

export const ChartLookContext = createContext<ChartLook>(DEFAULT_CHART_LOOK);

export function snapOf(look: ChartLook, series: 'bars' | 'line'): SnapTarget | 'value' | null {
  if (!look.snap) return null;
  return series === 'line' ? 'value' : look.snapTo;
}

export function chartLookOptions(look: ChartLook, gridLines: boolean): Record<string, unknown> {
  return {
    crosshair: { mode: 0 },
    grid: {
      vertLines: { visible: gridLines && look.gridMode !== 'horizontal' },
      horzLines: { visible: gridLines && look.gridMode !== 'vertical' },
    },
    timeScale: { rightBarStaysOnScroll: look.zoom === 'right' },
  };
}

const CHART_COLOUR_TOKEN: Readonly<Record<ChartColour, string>> = {
  lime: '--lit-text-1',
  white: '--lit-text-1',
  amber: '--lit-study-1',
  pink: '--lit-study-2',
  cyan: '--lit-study-3',
};

export function chartColourToken(look: ChartLook, accessible = false): string | null {
  const otherUp = accessible ? DEFAULT_CHART_LOOK.candleColours.other.up : look.candleColours.other.up;
  const single = (colour: ChartColour, unpicked: ChartColour) =>
    colour === unpicked && otherUp !== DEFAULT_CHART_LOOK.candleColours.other.up
      ? CANDLE_COLOUR_TOKEN[otherUp]
      : CHART_COLOUR_TOKEN[colour];
  if (look.mode === 'line') return single(look.lineColour, DEFAULT_CHART_LOOK.lineColour);
  if (look.mode === 'area') return single(look.areaColour, DEFAULT_CHART_LOOK.areaColour);
  if (look.mode === 'bars' && look.barColour !== 'updown') return CHART_COLOUR_TOKEN[look.barColour];
  return null;
}

export const CANDLE_COLOUR_TOKEN: Readonly<Record<CandleColour, string>> = {
  up: '--market-up',
  down: '--market-down',
  ...CHART_COLOUR_TOKEN,
};

export function candleColoursIn(
  look: ChartLook,
  read: (token: string) => string,
  accessible: boolean,
): Record<CandlePart, { up: string; down: string }> {
  const pair = (part: CandlePart) => {
    const picked = accessible ? DEFAULT_CHART_LOOK.candleColours[part] : look.candleColours[part];
    return { up: read(CANDLE_COLOUR_TOKEN[picked.up]), down: read(CANDLE_COLOUR_TOKEN[picked.down]) };
  };
  return { body: pair('body'), border: pair('border'), wick: pair('wick'), other: pair('other') };
}

const NO_FILL = 'transparent';

export function mainSeriesLook(
  look: ChartLook,
  name: string,
  candles: { up: string; down: string; parts?: Record<CandlePart, { up: string; down: string }> } | null,
): Record<string, unknown> {
  const shown = look.mainMarkers;
  const options: Record<string, unknown> = {
    priceLineVisible: shown && look.mainPriceLine,
    lastValueVisible: shown && look.mainPriceLabel,
    title: shown && look.mainName ? name : '',
  };
  if (candles) {
    const body = candles.parts?.body ?? candles;
    const border = candles.parts?.border ?? candles;
    const wick = candles.parts?.wick ?? candles;
    options.upColor = look.candleBody ? body.up : NO_FILL;
    options.downColor = look.candleBody ? body.down : NO_FILL;
    options.borderVisible = look.candleBorder;
    options.borderUpColor = border.up;
    options.borderDownColor = border.down;
    options.wickVisible = look.candleWick;
    if (candles.parts) {
      options.wickUpColor = wick.up;
      options.wickDownColor = wick.down;
    }
  }
  return options;
}

export const showsCountdown = (look: ChartLook): boolean => look.countdown;

export function compareSeriesLook(look: ChartLook, symbol: string): Record<string, unknown> {
  const shown = look.compareMarkers;
  return {
    priceLineVisible: shown && look.comparePriceLine,
    lastValueVisible: shown && look.comparePriceLabel,
    title: shown && look.compareName ? symbol : '',
  };
}

export function studySeriesLook(look: ChartLook): { priceLineVisible: boolean; lastValueVisible: boolean } {
  const shown = look.studyMarkers;
  return { priceLineVisible: shown && look.studyLastLine, lastValueVisible: shown && look.studyLastLabel };
}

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

export function orderKindOf(order: { type: string; trigger?: { role: string } | null }): OrderKind {
  const type = order.type.toLowerCase();
  if (/trail/.test(type) || /trail/.test(order.trigger?.role ?? '')) return 'trailingStop';
  if (order.trigger || /stop|take_profit|trigger/.test(type)) return /limit/.test(type) ? 'stopLimit' : 'stopMarket';
  return type === 'market' ? 'market' : 'limit';
}

export const drawsOrderKind = (look: ChartLook, kind: OrderKind): boolean => look.openOrders && look.orderKinds[kind];

export function pnlPercentOf(result: string | null, entryPrice: string, size: string): string | null {
  if (result === null) return null;
  const entry = (parseAmount(entryPrice) * parseAmount(size.replace(/^-/, ''))) / parseAmount('1');
  if (entry === 0n) return null;
  const bp = (parseAmount(result) * 1_000_000n) / entry;
  const abs = bp < 0n ? -bp : bp;
  const rounded = (abs + 50n) / 100n;
  return `${bp < 0n ? '-' : ''}${rounded / 100n}.${(rounded % 100n).toString().padStart(2, '0')}`;
}
