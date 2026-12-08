/**
 * The account's desk settings (`trade.desk.settings`): the order defaults for each market kind the venue trades and for
 * options, how the desk's tables are sorted, and the chart settings the desk already has, kept on the account so a second device opens the desk the same way.
 *
 * Stored through the identity preferences door (`preferences.get` / `preferences.set`, compare-and-set on `version`). A view
 * record only: it never places an order, changes a price or a balance, or is read by an authorisation. Every field is
 * optional, as in `ui.view`: a missing field means the person has not chosen, and the screen keeps its shipped default.
 * An unknown field is refused (every object is strict).
 */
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

export const DESK_SETTINGS_NAMESPACE = 'trade.desk.settings' as const;

/** The unit a ticket's size is typed in: the base asset, the venue's contracts, or the quote currency (dollars). */
export const SIZE_UNITS = ['base', 'contracts', 'quote'] as const;
export const sizeUnitSchema = z.enum(SIZE_UNITS);
export type SizeUnit = z.infer<typeof sizeUnitSchema>;

/** The market kinds the venue trades (`venueMarketSchema.kind`). */
export const DESK_MARKET_KINDS = venueMarketSchema.shape.kind.options;
export type DeskMarketKind = (typeof DESK_MARKET_KINDS)[number];

/** The intervals the desk chart offers: the quick row first, then the ones under More. */
export const DESK_CHART_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d', '3m', '30m', '2h', '6h', '12h', '1w'] as const;
/** The chart types the desk draws: every type the Charts room draws (intafaced issue 13043), so a saved chart keeps its type on the desk. */
export const DESK_CHART_MODES = ['candles', 'bars', 'line', 'area', 'columns', 'heikin-ashi'] as const;
/** The colours a line, area or bar chart can be drawn in, each one of the app's own; bars also keep their up and down pair. */
export const DESK_CHART_COLOURS = ['lime', 'white', 'amber', 'pink', 'cyan'] as const;
export const DESK_CHART_BAR_COLOURS = ['updown', ...DESK_CHART_COLOURS] as const;
/** The palette a candle's up and down colours are picked from: the app's own up and down, and the chart colours. */
export const DESK_CANDLE_COLOURS = ['up', 'down', ...DESK_CHART_COLOURS] as const;
/**
 * The parts of a candle with a colour of their own, and the up and down colour of every other chart type. The settings
 * refuse a pick that makes a part's up and down the same; the published schema cannot carry that rule.
 */
export const DESK_CANDLE_PARTS = ['body', 'border', 'wick', 'other'] as const;
const candlePairSchema = z.object({ up: z.enum(DESK_CANDLE_COLOURS).optional(), down: z.enum(DESK_CANDLE_COLOURS).optional() }).strict();

/** One market kind's order defaults: the time in force a new order starts on and the unit its size is typed in. */
export const deskOrderDefaultsSchema = z.object({ timeInForce: timeInForce.optional(), sizeUnit: sizeUnitSchema.optional() }).strict();
export type DeskOrderDefaults = z.infer<typeof deskOrderDefaultsSchema>;

/** The times in force an option order can take, and the one a new option order starts on. */
export const OPTION_TIMES_IN_FORCE = ['GTC', 'IOC', 'FOK'] as const;
export type OptionTimeInForce = (typeof OPTION_TIMES_IN_FORCE)[number];
export const deskOptionDefaultsSchema = z.object({ timeInForce: z.enum(OPTION_TIMES_IN_FORCE).optional() }).strict();

/** How a desk table is sorted, by table (a watchlist by its own id): the column and the direction its rows run. */
export const DESK_TABLE_SORTS_MAX = 100;
export const deskTableSortSchema = z
  .object({ columnId: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/, 'column'), direction: z.enum(['asc', 'desc']) })
  .strict();
export const deskTableSortsSchema = z
  .record(z.string().regex(/^[a-z][A-Za-z0-9:._-]{0,159}$/, 'table'), deskTableSortSchema)
  .refine((sorts) => Object.keys(sorts).length <= DESK_TABLE_SORTS_MAX, 'too many tables');
export type DeskTableSort = z.infer<typeof deskTableSortSchema>;

/** The chart's nine switches (symbol name, status line, scales, grid, order button, alert levels). */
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

/** Where the crosshair snaps on a bar when snapping is on: one of the bar's prices, or the nearest of the four. */
export const DESK_CHART_SNAP_TARGETS = ['open', 'close', 'ohlc', 'high', 'low'] as const;
/** Which gridlines the chart draws while gridlines are on. */
export const DESK_CHART_GRID_MODES = ['both', 'vertical', 'horizontal'] as const;
/** What a zoom keeps in place: the chart's right edge (the newest bar) or the bar under the pointer. */
export const DESK_CHART_ZOOM_ANCHORS = ['right', 'cursor'] as const;
/** How an open position's result is written on its line: an amount in the quote asset, or a percent of the entry value. */
export const DESK_CHART_PNL_UNITS = ['amount', 'percent'] as const;
/** The order kinds an open-order line can be (a trailing stop only where the venue offers one). */
export const DESK_CHART_ORDER_KINDS = ['market', 'limit', 'stopMarket', 'stopLimit', 'trailingStop'] as const;

/**
 * The chart's drawing settings beyond the nine switches (the redesign's Chart pages): the chart type and its colour,
 * crosshair snap and its target,
 * zoom anchor, gridline directions, high and low markers, the price line, price label and name of the main market, of
 * compared markets and of indicators, the countdown to the next candle, open-order lines by kind, resting option orders on their underlying's chart, the open position's result unit, stacked labels, and
 * which parts of a candle are drawn and each part's up and down colour, from the app's own palette.
 */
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

/** Fixed guards against a runaway write, not owner limits: the owner's compare cap and drawing cap are lower and refuse first. */
export const DESK_COMPARE_MAX = 8;
export const DESK_DRAWING_GROUPS_MAX = 50;

/** The markets compared on one market's desk chart, in the order they were added; each once, never the market itself. */
export const deskComparisonsSchema = z.array(marketSymbolSchema).max(DESK_COMPARE_MAX);

/**
 * The drawings on one market's desk chart, as the chart keeps them (by bar time and decimal price, never by pixel): the
 * template's drawing shape with the group it sits in, the groups, and the chart's "hide all".
 */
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

/** The indicators on the desk's charts, as the chart keeps them: each one's settings, and the last settings of a removed one. */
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

/** The comparisons per market on one chart: each compared market once, never the market itself. */
const deskComparisonsBySymbolSchema = z
  .record(marketSymbolSchema, deskComparisonsSchema)
  .refine(
    (bySymbol) => Object.entries(bySymbol).every(([symbol, list]) => !list.includes(symbol) && new Set(list).size === list.length),
    'each compared market once, never the market itself',
  );

/** The most charts whose own settings the record keeps; a client prunes the ids no layout uses before it reaches this. */
export const DESK_CHART_PANELS_MAX = 64;

/** A chart's own id: its panel's id and the moment it first kept a setting (`${panel.id}-${Date.now().toString(36)}`, 64 at most). */
export const deskChartIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'chart id');

/**
 * One chart's own settings, kept apart from every other chart (two charts of one market can differ): its indicators, and
 * per market its comparisons and drawings. A missing field means the chart has none of its own and shows the shared ones;
 * an empty list or an empty drawing set is kept, since that is how a chart says "none here".
 */
export const deskChartPanelSchema = z
  .object({
    studies: deskStudiesSchema.optional(),
    compare: deskComparisonsBySymbolSchema.optional(),
    drawings: z.record(marketSymbolSchema, deskDrawingDocSchema).optional(),
  })
  .strict();
export type DeskChartPanel = z.infer<typeof deskChartPanelSchema>;

/** Each chart's own settings, by its chart id. */
export const deskChartPanelsSchema = z
  .record(deskChartIdSchema, deskChartPanelSchema)
  .refine((panels) => Object.keys(panels).length <= DESK_CHART_PANELS_MAX, 'too many charts');

/** The intervals a person keeps as buttons under the chart, in the order they chose; each once. */
export const deskIntervalFavouritesSchema = z
  .array(z.enum(DESK_CHART_INTERVALS))
  .max(DESK_CHART_INTERVALS.length)
  .refine((intervals) => new Set(intervals).size === intervals.length, 'each interval once');

/**
 * The chart settings: the nine switches, the drawing settings, the desk chart's interval, its indicators, whether a new
 * drawing snaps to the bars' prices, per market the comparisons and the drawings on it (the perp desk's chart, so they follow the person to every device),
 * the favourite intervals, and each chart's own settings (`panels`, read before the shared ones). No setting the chart lacks.
 */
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

/**
 * The desk's keys a person can change. The trading keys and Settings are one key, with or without Shift; the layout keys
 * need Alt (Option). Every key is matched by its `KeyboardEvent.code`, so it is the same key on every keyboard layout.
 */
export const DESK_KEY_ACTIONS = [
  'buyMarket',
  'sellMarket',
  'buyLimit',
  'sellLimit',
  'focusSize',
  'flatten',
  'settings',
  'previousLayout',
  'nextLayout',
  'newLayout',
] as const;
export type DeskKeyAction = (typeof DESK_KEY_ACTIONS)[number];
/** The actions whose key needs Alt (Option): moving between layouts and making one. */
export const DESK_LAYOUT_KEY_ACTIONS: readonly DeskKeyAction[] = ['previousLayout', 'nextLayout', 'newLayout'];

/**
 * The keys a person may give an action, by `KeyboardEvent.code`: letters, digits, punctuation that is no browser's or
 * chart's own, and (with Alt only) the arrow and page keys. Everything else is refused: Tab, Enter, Space, Esc, Backspace,
 * Delete, `/` and `?` (search and the shortcuts), `-` and `=` (chart zoom), the function keys, the numpad and the
 * modifiers themselves.
 */
export const DESK_KEY_CODE =
  /^(Key[A-Z]|Digit[0-9]|Comma|Period|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Backquote|IntlBackslash|ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Home|End|PageUp|PageDown)$/;
const NAVIGATION_CODE = /^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/;
/** With Alt, the keys that stay fixed (Alt+1 to 8 jumps to a layout) or are the browser's (Alt+D, E and F open its address bar and menus). */
const ALT_HELD_CODE = /^(Digit[1-8]|KeyD|KeyE|KeyF)$/;

/** One key: its code, and whether Shift and Alt are held with it. Ctrl and ⌘ are never part of a desk key. */
export const deskKeySchema = z.object({ code: z.string().regex(DESK_KEY_CODE, 'key'), shift: z.boolean(), alt: z.boolean() }).strict();
export type DeskKey = z.infer<typeof deskKeySchema>;

/** The keys each action has until a person changes them: today's keys. */
export const DESK_KEY_DEFAULTS: Readonly<Record<DeskKeyAction, DeskKey>> = {
  buyMarket: { code: 'KeyB', shift: false, alt: false },
  sellMarket: { code: 'KeyS', shift: false, alt: false },
  buyLimit: { code: 'KeyB', shift: true, alt: false },
  sellLimit: { code: 'KeyS', shift: true, alt: false },
  focusSize: { code: 'KeyQ', shift: true, alt: false },
  flatten: { code: 'KeyF', shift: false, alt: false },
  settings: { code: 'Comma', shift: false, alt: false },
  previousLayout: { code: 'ArrowLeft', shift: false, alt: true },
  nextLayout: { code: 'ArrowRight', shift: false, alt: true },
  newLayout: { code: 'KeyN', shift: false, alt: true },
};

/** Why an action can't take a key: a layout key without Alt, another key with it, or a key the browser or the desk keeps. */
export type DeskKeyRefusal = 'alt_needed' | 'alt_refused' | 'key_kept';

/** Why `action` can't take `key`, or null when it may. Who else holds the key is `deskKeyHolder`'s question. */
export function deskKeyRefusal(action: DeskKeyAction, key: DeskKey): DeskKeyRefusal | null {
  if (!DESK_KEY_CODE.test(key.code)) return 'key_kept';
  if (DESK_LAYOUT_KEY_ACTIONS.includes(action)) {
    if (!key.alt) return 'alt_needed';
    return ALT_HELD_CODE.test(key.code) ? 'key_kept' : null;
  }
  if (key.alt) return 'alt_refused';
  return NAVIGATION_CODE.test(key.code) ? 'key_kept' : null;
}

/** The keys a person changed: all off at once (all but Ctrl or ⌘ with /, the way back), and each changed action's key, null for none. */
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

/** The key an action has: the person's own (null when they cleared it), else its default. */
export function boundKey(keys: DeskKeys | undefined, action: DeskKeyAction): DeskKey | null {
  const own = keys?.bound?.[action];
  return own === undefined ? DESK_KEY_DEFAULTS[action] : own;
}

/** The other action that holds `key`, which must be cleared there first (no key is ever swapped silently), or null. */
export function deskKeyHolder(keys: DeskKeys | undefined, action: DeskKeyAction, key: DeskKey): DeskKeyAction | null {
  return (
    DESK_KEY_ACTIONS.find((other) => {
      if (other === action) return false;
      const held = boundKey(keys, other);
      return held !== null && held.code === key.code && held.shift === key.shift && held.alt === key.alt;
    }) ?? null
  );
}

/** The keys, as the server keeps them: each key one its action may take, and no key held by two actions (defaults included). */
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

export const deskSettingsValueSchema = z
  .object({
    orders: z
      .object({
        perpetual: deskOrderDefaultsSchema.optional(),
        spot: deskOrderDefaultsSchema.optional(),
        option: deskOptionDefaultsSchema.optional(),
      })
      .strict()
      .optional(),
    chart: deskChartSettingsSchema.optional(),
    sorts: deskTableSortsSchema.optional(),
    keys: deskKeysSchema.optional(),
  })
  .strict();
export type DeskSettingsValue = z.infer<typeof deskSettingsValueSchema>;

export const deskSettingsPreferenceSchema = z
  .object({ namespace: z.literal(DESK_SETTINGS_NAMESPACE), version: z.number().int(), value: deskSettingsValueSchema.nullable() })
  .strict();
export type DeskSettingsPreference = z.infer<typeof deskSettingsPreferenceSchema>;

/**
 * The client request id of a write: a business key per (person, version read, value written), never random. The value is
 * in it because a refused write (a record over the size guard) is followed by a different one on the same version.
 */
export function deskSettingsRequestId(userId: string, ifVersion: number, value: unknown): string {
  return `desk-settings:${userId.toLowerCase()}:${ifVersion}:${digest(JSON.stringify(value))}`;
}

/** A short, stable digest (FNV-1a, 64 bits), as the chart templates' request id. */
function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
