import { z } from 'zod';
import { timeInForce, venueMarketSchema } from './trade-venue-door.js';
import { marketSymbolSchema } from './market-symbol.js';
import {
  CHART_TEMPLATE_DRAWINGS_MAX,
  CHART_TEMPLATE_STUDIES_MAX,
  templateDrawingSchema,
  templatePanesSchema,
  templateStudySchema,
} from './chart-templates-preferences.js';

import { DESK_SETTINGS_NAMESPACE, TICKET_DEFAULTS_NAMESPACE } from './desk-preference-namespaces.js';
export { DESK_SETTINGS_NAMESPACE, TICKET_DEFAULTS_NAMESPACE };

export const SIZE_UNITS = ['base', 'contracts', 'quote'] as const;
export const sizeUnitSchema = z.enum(SIZE_UNITS);
export type SizeUnit = z.infer<typeof sizeUnitSchema>;

export const DESK_MARKET_KINDS = venueMarketSchema.shape.kind.options;
export type DeskMarketKind = (typeof DESK_MARKET_KINDS)[number];

export const DESK_CHART_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d', '3m', '30m', '2h', '6h', '12h', '1w'] as const;
export const DESK_CHART_MODES = ['candles', 'bars', 'line', 'area', 'columns', 'heikin-ashi'] as const;
export const DESK_CHART_COLOURS = ['lime', 'white', 'amber', 'pink', 'cyan'] as const;
export const DESK_CHART_BAR_COLOURS = ['updown', ...DESK_CHART_COLOURS] as const;
export const DESK_CANDLE_COLOURS = ['up', 'down', ...DESK_CHART_COLOURS] as const;
export const DESK_CANDLE_PARTS = ['body', 'border', 'wick', 'other'] as const;
const candlePairSchema = z.object({ up: z.enum(DESK_CANDLE_COLOURS).optional(), down: z.enum(DESK_CANDLE_COLOURS).optional() }).strict();

export const deskOrderDefaultsSchema = z.object({ timeInForce: timeInForce.optional(), sizeUnit: sizeUnitSchema.optional() }).strict();
export type DeskOrderDefaults = z.infer<typeof deskOrderDefaultsSchema>;

export const OPTION_TIMES_IN_FORCE = ['GTC', 'IOC', 'FOK'] as const;
export type OptionTimeInForce = (typeof OPTION_TIMES_IN_FORCE)[number];
export const deskOptionDefaultsSchema = z.object({ timeInForce: z.enum(OPTION_TIMES_IN_FORCE).optional() }).strict();

export const DESK_TABLE_SORTS_MAX = 100;
export const deskTableSortSchema = z
  .object({ columnId: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/, 'column'), direction: z.enum(['asc', 'desc']) })
  .strict();
export const deskTableSortsSchema = z
  .record(z.string().regex(/^[a-z][A-Za-z0-9:._-]{0,159}$/, 'table'), deskTableSortSchema)
  .refine((sorts) => Object.keys(sorts).length <= DESK_TABLE_SORTS_MAX, 'too many tables');
export type DeskTableSort = z.infer<typeof deskTableSortSchema>;

export const deskChartSwitchesSchema = z
  .object({
    showName: z.boolean().optional(),
    showTime: z.boolean().optional(),
    showChange: z.boolean().optional(),
    priceScale: z.boolean().optional(),
    timeScale: z.boolean().optional(),
    logScale: z.boolean().optional(),
    gridLines: z.boolean().optional(),
    orderButton: z.boolean().optional(),
    alertLevels: z.boolean().optional(),
  })
  .strict();

export const DESK_CHART_SNAP_TARGETS = ['open', 'close', 'ohlc', 'high', 'low'] as const;
export const DESK_CHART_GRID_MODES = ['both', 'vertical', 'horizontal'] as const;
export const DESK_CHART_ZOOM_ANCHORS = ['right', 'cursor'] as const;
export const DESK_CHART_PNL_UNITS = ['amount', 'percent'] as const;
export const DESK_CHART_ORDER_KINDS = ['market', 'limit', 'stopMarket', 'stopLimit', 'trailingStop'] as const;

export const deskChartLookSchema = z
  .object({
    mode: z.enum(DESK_CHART_MODES).optional(),
    lineColour: z.enum(DESK_CHART_COLOURS).optional(),
    areaColour: z.enum(DESK_CHART_COLOURS).optional(),
    barColour: z.enum(DESK_CHART_BAR_COLOURS).optional(),
    zoom: z.enum(DESK_CHART_ZOOM_ANCHORS).optional(),
    snap: z.boolean().optional(),
    snapTo: z.enum(DESK_CHART_SNAP_TARGETS).optional(),
    gridMode: z.enum(DESK_CHART_GRID_MODES).optional(),
    highLow: z.boolean().optional(),
    mainMarkers: z.boolean().optional(),
    mainPriceLine: z.boolean().optional(),
    mainPriceLabel: z.boolean().optional(),
    mainName: z.boolean().optional(),
    countdown: z.boolean().optional(),
    compareMarkers: z.boolean().optional(),
    comparePriceLine: z.boolean().optional(),
    comparePriceLabel: z.boolean().optional(),
    compareName: z.boolean().optional(),
    studyMarkers: z.boolean().optional(),
    studyLastLine: z.boolean().optional(),
    studyLastLabel: z.boolean().optional(),
    openOrders: z.boolean().optional(),
    orderKinds: z
      .object({
        market: z.boolean().optional(),
        limit: z.boolean().optional(),
        stopMarket: z.boolean().optional(),
        stopLimit: z.boolean().optional(),
        trailingStop: z.boolean().optional(),
      })
      .strict()
      .optional(),
    openPositions: z.boolean().optional(),
    optionOrders: z.boolean().optional(),
    optionPositions: z.boolean().optional(),
    pnlUnit: z.enum(DESK_CHART_PNL_UNITS).optional(),
    stackLabels: z.boolean().optional(),
    candleBody: z.boolean().optional(),
    candleBorder: z.boolean().optional(),
    candleWick: z.boolean().optional(),
    candleColours: z
      .object({
        body: candlePairSchema.optional(),
        border: candlePairSchema.optional(),
        wick: candlePairSchema.optional(),
        other: candlePairSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type DeskChartLook = z.infer<typeof deskChartLookSchema>;

export const DESK_COMPARE_MAX = 8;
export const DESK_DRAWING_GROUPS_MAX = 50;

export const deskComparisonsSchema = z.array(marketSymbolSchema).max(DESK_COMPARE_MAX);

export const deskDrawingDocSchema = z
  .object({
    version: z.literal(1),
    drawings: z
      .array(
        templateDrawingSchema
          .extend({
            groupId: z
              .string()
              .regex(/^[A-Za-z0-9:_-]{1,64}$/, 'id')
              .optional(),
          })
          .strict(),
      )
      .max(CHART_TEMPLATE_DRAWINGS_MAX),
    groups: z
      .array(z.object({ id: z.string().regex(/^[A-Za-z0-9:_-]{1,64}$/, 'id'), name: z.string().max(64), hidden: z.boolean() }).strict())
      .max(DESK_DRAWING_GROUPS_MAX),
    hiddenAll: z.boolean(),
  })
  .strict()
  .refine((doc) => new Set(doc.drawings.map((drawing) => drawing.id)).size === doc.drawings.length, 'each drawing id once');
export type DeskDrawingDoc = z.infer<typeof deskDrawingDocSchema>;

export const deskStudiesSchema = z
  .object({
    studies: z.array(templateStudySchema).max(CHART_TEMPLATE_STUDIES_MAX),
    remembered: z.record(templateStudySchema.shape.kind, templateStudySchema.pick({ inputs: true, color: true }).strict()),
    legendAlways: z.boolean(),
    panes: templatePanesSchema.optional(),
  })
  .strict()
  .refine((store) => new Set(store.studies.map((study) => study.id)).size === store.studies.length, 'each indicator id once');
export type DeskStudies = z.infer<typeof deskStudiesSchema>;

const deskComparisonsBySymbolSchema = z
  .record(marketSymbolSchema, deskComparisonsSchema)
  .refine(
    (bySymbol) => Object.entries(bySymbol).every(([symbol, list]) => !list.includes(symbol) && new Set(list).size === list.length),
    'each compared market once, never the market itself',
  );

export const DESK_CHART_PANELS_MAX = 64;

export const deskChartIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'chart id');

export const deskChartPanelSchema = z
  .object({
    studies: deskStudiesSchema.optional(),
    compare: deskComparisonsBySymbolSchema.optional(),
    drawings: z.record(marketSymbolSchema, deskDrawingDocSchema).optional(),
  })
  .strict();
export type DeskChartPanel = z.infer<typeof deskChartPanelSchema>;

export const deskChartPanelsSchema = z
  .record(deskChartIdSchema, deskChartPanelSchema)
  .refine((panels) => Object.keys(panels).length <= DESK_CHART_PANELS_MAX, 'too many charts');

export const deskIntervalFavouritesSchema = z
  .array(z.enum(DESK_CHART_INTERVALS))
  .max(DESK_CHART_INTERVALS.length)
  .refine((intervals) => new Set(intervals).size === intervals.length, 'each interval once');

export const deskChartSettingsSchema = deskChartSwitchesSchema
  .extend(deskChartLookSchema.shape)
  .extend({
    interval: z.enum(DESK_CHART_INTERVALS).optional(),
    studies: deskStudiesSchema.optional(),
    drawingSnap: z.boolean().optional(),
    compare: deskComparisonsBySymbolSchema.optional(),
    drawings: z.record(marketSymbolSchema, deskDrawingDocSchema).optional(),
    intervalFavourites: deskIntervalFavouritesSchema.optional(),
    panels: deskChartPanelsSchema.optional(),
  })
  .strict();
export type DeskChartSettings = z.infer<typeof deskChartSettingsSchema>;

export const DESK_KEY_ACTIONS = [
  'buyMarket',
  'sellMarket',
  'buyLimit',
  'sellLimit',
  'focusSize',
  'flatten',
  'closePosition',
  'cancelOrders',
  'settings',
  'previousLayout',
  'nextLayout',
  'newLayout',
] as const;
export type DeskKeyAction = (typeof DESK_KEY_ACTIONS)[number];
export const DESK_LAYOUT_KEY_ACTIONS: readonly DeskKeyAction[] = ['previousLayout', 'nextLayout', 'newLayout'];

export const DESK_KEY_CODE =
  /^(Key[A-Z]|Digit[0-9]|Comma|Period|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Backquote|IntlBackslash|ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Home|End|PageUp|PageDown)$/;
const NAVIGATION_CODE = /^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/;
const ALT_HELD_CODE = /^(Digit[1-8]|KeyD|KeyE|KeyF)$/;

export const deskKeySchema = z.object({ code: z.string().regex(DESK_KEY_CODE, 'key'), shift: z.boolean(), alt: z.boolean() }).strict();
export type DeskKey = z.infer<typeof deskKeySchema>;

export const DESK_KEY_DEFAULTS: Readonly<Record<DeskKeyAction, DeskKey | null>> = {
  buyMarket: { code: 'KeyB', shift: false, alt: false },
  sellMarket: { code: 'KeyS', shift: false, alt: false },
  buyLimit: { code: 'KeyB', shift: true, alt: false },
  sellLimit: { code: 'KeyS', shift: true, alt: false },
  focusSize: { code: 'KeyQ', shift: true, alt: false },
  flatten: { code: 'KeyF', shift: false, alt: false },
  closePosition: null,
  cancelOrders: null,
  settings: { code: 'Comma', shift: false, alt: false },
  previousLayout: { code: 'ArrowLeft', shift: false, alt: true },
  nextLayout: { code: 'ArrowRight', shift: false, alt: true },
  newLayout: { code: 'KeyN', shift: false, alt: true },
};

export type DeskKeyRefusal = 'alt_needed' | 'alt_refused' | 'key_kept';

export function deskKeyRefusal(action: DeskKeyAction, key: DeskKey): DeskKeyRefusal | null {
  if (!DESK_KEY_CODE.test(key.code)) return 'key_kept';
  if (DESK_LAYOUT_KEY_ACTIONS.includes(action)) {
    if (!key.alt) return 'alt_needed';
    return ALT_HELD_CODE.test(key.code) ? 'key_kept' : null;
  }
  if (key.alt) return 'alt_refused';
  return NAVIGATION_CODE.test(key.code) ? 'key_kept' : null;
}

const deskKeyOrNone = deskKeySchema.nullable().optional();
const deskKeysShape = z
  .object({
    off: z.boolean().optional(),
    bound: z
      .object({
        buyMarket: deskKeyOrNone,
        sellMarket: deskKeyOrNone,
        buyLimit: deskKeyOrNone,
        sellLimit: deskKeyOrNone,
        focusSize: deskKeyOrNone,
        flatten: deskKeyOrNone,
        closePosition: deskKeyOrNone,
        cancelOrders: deskKeyOrNone,
        settings: deskKeyOrNone,
        previousLayout: deskKeyOrNone,
        nextLayout: deskKeyOrNone,
        newLayout: deskKeyOrNone,
      } satisfies Record<DeskKeyAction, typeof deskKeyOrNone>)
      .strict()
      .optional(),
  })
  .strict();
export type DeskKeys = z.infer<typeof deskKeysShape>;

export function boundKey(keys: DeskKeys | undefined, action: DeskKeyAction): DeskKey | null {
  const own = keys?.bound?.[action];
  return own === undefined ? DESK_KEY_DEFAULTS[action] : own;
}

export function deskKeyHolder(keys: DeskKeys | undefined, action: DeskKeyAction | null, key: DeskKey): DeskKeyAction | null {
  return (
    DESK_KEY_ACTIONS.find((other) => {
      if (other === action) return false;
      const held = boundKey(keys, other);
      return held !== null && held.code === key.code && held.shift === key.shift && held.alt === key.alt;
    }) ?? null
  );
}

export const deskKeysSchema = deskKeysShape
  .refine(
    (keys) =>
      DESK_KEY_ACTIONS.every((action) => {
        const own = keys.bound?.[action];
        return own === undefined || own === null || deskKeyRefusal(action, own) === null;
      }),
    'each key one its action may take',
  )
  .refine(
    (keys) =>
      DESK_KEY_ACTIONS.every((action) => {
        const key = boundKey(keys, action);
        return key === null || deskKeyHolder(keys, action, key) === null;
      }),
    'each key held by one action',
  );

export const DESK_WORDS_MAX = 50;
export const DESK_WORD_LINE_MAX = 200;
export const DESK_WORD = /^[a-z][a-z0-9-]{1,19}$/;
const deskWordSchema = z.object({ word: z.string().regex(DESK_WORD, 'word'), line: z.string().min(1).max(DESK_WORD_LINE_MAX) }).strict();
export type DeskWord = z.infer<typeof deskWordSchema>;

export const deskSettingsValueSchema = z
  .object({
    orders: z
      .object({
        perpetual: deskOrderDefaultsSchema.optional(),
        spot: deskOrderDefaultsSchema.optional(),
        option: deskOptionDefaultsSchema.optional(),
        holdToClose: z.boolean().optional(),
      })
      .strict()
      .optional(),
    chart: deskChartSettingsSchema.optional(),
    sorts: deskTableSortsSchema.optional(),
    keys: deskKeysSchema.optional(),
    words: z.array(deskWordSchema).max(DESK_WORDS_MAX).optional(),
  })
  .strict();
export type DeskSettingsValue = z.infer<typeof deskSettingsValueSchema>;

export const deskSettingsPreferenceSchema = z
  .object({ namespace: z.literal(DESK_SETTINGS_NAMESPACE), version: z.number().int(), value: deskSettingsValueSchema.nullable() })
  .strict();
export type DeskSettingsPreference = z.infer<typeof deskSettingsPreferenceSchema>;

export function deskSettingsRequestId(userId: string, ifVersion: number, value: unknown): string {
  return `desk-settings:${userId.toLowerCase()}:${ifVersion}:${digest(JSON.stringify(value))}`;
}

export const TICKET_SIZE_KEYS = 5;
export const TICKET_DEFAULT_MARKETS_MAX = 200;
const amountAboveZero = z.string().regex(/^(?:[1-9]\d{0,14}(?:\.\d{1,18})?|0\.\d{0,17}[1-9])$/, 'an amount above zero');
const shareOfFree = z.string().regex(/^(?:100|[1-9]\d?(?:\.\d{1,2})?|0\.\d?[1-9])$/, 'a share above 0 and at most 100');
const TICKET_AMOUNTS = { base: amountAboveZero, quote: amountAboveZero, share: shareOfFree } as const;
const sizeIn = <U extends keyof typeof TICKET_AMOUNTS>(unit: U) =>
  z.object({ unit: z.literal(unit), amount: TICKET_AMOUNTS[unit] }).strict();
const sizeKeysIn = <U extends keyof typeof TICKET_AMOUNTS>(unit: U) =>
  z.object({ unit: z.literal(unit), amounts: z.array(TICKET_AMOUNTS[unit]).length(TICKET_SIZE_KEYS) }).strict();

export type TicketAmountUnit = keyof typeof TICKET_AMOUNTS;
export const isTicketAmount = (unit: TicketAmountUnit, amount: string): boolean => TICKET_AMOUNTS[unit].safeParse(amount).success;

const ticketType = z.enum(['limit', 'market']).optional();

const everyMarketTicketSchema = z
  .object({
    type: ticketType,
    size: z.union([sizeIn('quote'), sizeIn('share')]).optional(),
    keys: z.union([sizeKeysIn('quote'), sizeKeysIn('share')]).optional(),
  })
  .strict();
const oneMarketTicketSchema = z
  .object({
    type: ticketType,
    size: z
      .union([sizeIn('base'), sizeIn('quote'), sizeIn('share')])
      .nullable()
      .optional(),
    keys: z.union([sizeKeysIn('base'), sizeKeysIn('quote'), sizeKeysIn('share')]).optional(),
  })
  .strict();
export type MarketTicketDefaults = z.infer<typeof oneMarketTicketSchema>;

const ticketDefaultsByKindSchema = z
  .object({
    every: everyMarketTicketSchema.optional(),
    markets: z
      .record(marketSymbolSchema, oneMarketTicketSchema)
      .refine((markets) => Object.keys(markets).length <= TICKET_DEFAULT_MARKETS_MAX, 'too many markets')
      .optional(),
  })
  .strict();
export type TicketDefaultsByKind = z.infer<typeof ticketDefaultsByKindSchema>;

export const ticketDefaultsValueSchema = z
  .object({ perpetual: ticketDefaultsByKindSchema.optional(), spot: ticketDefaultsByKindSchema.optional() })
  .strict();
export type TicketDefaultsValue = z.infer<typeof ticketDefaultsValueSchema>;

export const ticketDefaultsPreferenceSchema = z
  .object({ namespace: z.literal(TICKET_DEFAULTS_NAMESPACE), version: z.number().int(), value: ticketDefaultsValueSchema.nullable() })
  .strict();

export function ticketDefaultsRequestId(userId: string, ifVersion: number, value: unknown): string {
  return `desk-tickets:${userId.toLowerCase()}:${ifVersion}:${digest(JSON.stringify(value))}`;
}

function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
