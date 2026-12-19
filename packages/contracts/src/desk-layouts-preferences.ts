import { z } from 'zod';
import { linkedMarketSymbolSchema, marketSymbolSchema } from './market-symbol.js';

import { DESK_LAYOUTS_NAMESPACE } from './desk-preference-namespaces.js';
export { DESK_LAYOUTS_NAMESPACE };

export const DESK_LAYOUTS_HARD_MAX = 100;
export const DESK_LAYOUTS_DELETED_HARD_MAX = 200;
export const DESK_DEFAULTS_HARD_MAX = 32;

export const DESK_WIDGET_IDS = ['markets', 'chart', 'book', 'trades'] as const;
export const DESK_V1_PRESET_IDS = ['classic', 'advanced'] as const;
export const DESK_PERP_PRESET_IDS = ['trade', 'chart-focus', 'two-charts', 'scanner', 'pnl', 'options'] as const;
export type DeskPerpPresetId = (typeof DESK_PERP_PRESET_IDS)[number];
export const DESK_SPOT_PRESET_IDS = ['trade', 'chart-focus'] as const satisfies readonly DeskPerpPresetId[];
export type DeskSpotPresetId = (typeof DESK_SPOT_PRESET_IDS)[number];
export const DESK_PRESET_IDS = [...DESK_V1_PRESET_IDS, ...DESK_PERP_PRESET_IDS] as const;
export const DESK_LAYOUT_INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w'] as const;

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'id');
const symbol = marketSymbolSchema;
const at = z.string().datetime({ offset: true });

export const DESK_LINK_COLOURS = ['red', 'green', 'blue', 'amber'] as const;
export type DeskLinkColour = (typeof DESK_LINK_COLOURS)[number];
export const DESK_LINK_MARKET_KINDS = ['spot', 'perpetual'] as const;

const colour = z.enum(DESK_LINK_COLOURS);

export const deskLinkContextSchema = z
  .object({
    symbol: linkedMarketSymbolSchema,
    venue: id,
    kind: z.enum(DESK_LINK_MARKET_KINDS),
  })
  .strict();
export type DeskLinkContext = z.infer<typeof deskLinkContextSchema>;

export const deskLinksSchema = z
  .object({
    members: z
      .object({ markets: colour.optional(), chart: colour.optional(), book: colour.optional(), trades: colour.optional() })
      .strict(),
    groups: z
      .object({
        red: deskLinkContextSchema.optional(),
        green: deskLinkContextSchema.optional(),
        blue: deskLinkContextSchema.optional(),
        amber: deskLinkContextSchema.optional(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (links) =>
      DESK_WIDGET_IDS.every((panel) => {
        const name = links.members[panel];
        return name === undefined || links.groups[name] !== undefined;
      }),
    "each member's group carries a market",
  )
  .refine(
    (links) =>
      DESK_LINK_COLOURS.every((name) => links.groups[name] === undefined || DESK_WIDGET_IDS.some((panel) => links.members[panel] === name)),
    'each group has a member',
  );
export type DeskLinks = z.infer<typeof deskLinksSchema>;

export const deskWorkspaceV1Schema = z
  .object({
    v: z.literal(1),
    preset: z.enum(DESK_V1_PRESET_IDS),
    order: z.array(z.enum(DESK_WIDGET_IDS)).min(1).max(DESK_WIDGET_IDS.length),
    widths: z
      .object({
        markets: z.number().min(10).max(32).optional(),
        book: z.number().min(10).max(32).optional(),
        trades: z.number().min(10).max(32).optional(),
      })
      .strict(),
    links: deskLinksSchema.optional(),
  })
  .strict()
  .refine((desk) => new Set(desk.order).size === desk.order.length, 'each widget once')
  .refine(
    (desk) => DESK_WIDGET_IDS.every((panel) => desk.links?.members[panel] === undefined || desk.order.includes(panel)),
    'a linked panel is on the desk',
  );

export type DeskWorkspaceV1 = z.infer<typeof deskWorkspaceV1Schema>;

export const DESK_PANEL_TYPES = [
  'chart',
  'order-entry',
  'positions',
  'orders',
  'watchlist',
  'depth',
  'tape',
  'news',
  'account',
  'scanner',
  'pnl',
  'closed-trades',
  'social',
] as const;
export type KnownDeskPanelType = (typeof DESK_PANEL_TYPES)[number];
export const isKnownPanelType = (type: string): type is KnownDeskPanelType => DESK_PANEL_TYPES.some((known) => known === type);

export const DESK_GRID_COLUMNS = 24;
export const DESK_GRID_ROWS_MAX = 512;
export const DESK_PANELS_HARD_MAX = 32;
export const DESK_PANEL_SETTINGS_MAX_CHARS = 4096;

export type DeskPanelSetting = string | number | boolean | null | DeskPanelSetting[] | { [key: string]: DeskPanelSetting };
const panelSetting: z.ZodType<DeskPanelSetting> = z.lazy(() =>
  z.union([
    z.string().max(DESK_PANEL_SETTINGS_MAX_CHARS),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(panelSetting).max(256),
    z.record(z.string().max(64), panelSetting),
  ]),
);

const panelType = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/, 'panel type');
const cell = z.number().int();

export const deskPanelSchema = z
  .object({
    id,
    type: panelType,
    settings: z
      .record(z.string().max(64), panelSetting)
      .refine((settings) => JSON.stringify(settings).length <= DESK_PANEL_SETTINGS_MAX_CHARS, 'settings too large'),
    grid: z
      .object({
        x: cell.min(0).max(DESK_GRID_COLUMNS - 1),
        y: cell.min(0).max(DESK_GRID_ROWS_MAX - 1),
        w: cell.min(1).max(DESK_GRID_COLUMNS),
        h: cell.min(1).max(DESK_GRID_ROWS_MAX),
      })
      .strict()
      .refine((grid) => grid.x + grid.w <= DESK_GRID_COLUMNS, 'inside the columns')
      .refine((grid) => grid.y + grid.h <= DESK_GRID_ROWS_MAX, 'inside the rows'),
  })
  .strict();
export type DeskPanel = z.infer<typeof deskPanelSchema>;

type Grid = DeskPanel['grid'];
const overlaps = (a: Grid, b: Grid) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const deskPanelLinksSchema = z
  .object({
    members: z.record(id, colour),
    groups: z
      .object({
        red: deskLinkContextSchema.optional(),
        green: deskLinkContextSchema.optional(),
        blue: deskLinkContextSchema.optional(),
        amber: deskLinkContextSchema.optional(),
      })
      .strict(),
  })
  .strict()
  .refine((links) => Object.values(links.members).every((name) => links.groups[name] !== undefined), "each member's group carries a market")
  .refine(
    (links) => DESK_LINK_COLOURS.every((name) => links.groups[name] === undefined || Object.values(links.members).includes(name)),
    'each group has a member',
  );
export type DeskPanelLinks = z.infer<typeof deskPanelLinksSchema>;

export const deskWorkspaceV2Schema = z
  .object({
    v: z.literal(2),
    columns: z.literal(DESK_GRID_COLUMNS),
    preset: z.enum(DESK_PRESET_IDS).optional(),
    panels: z.array(deskPanelSchema).min(1).max(DESK_PANELS_HARD_MAX),
    links: deskPanelLinksSchema.optional(),
  })
  .strict()
  .refine((desk) => new Set(desk.panels.map((panel) => panel.id)).size === desk.panels.length, 'each panel id once')
  .refine(
    (desk) => Object.keys(desk.links?.members ?? {}).every((member) => desk.panels.some((panel) => panel.id === member)),
    'a linked panel is on the desk',
  )
  .refine(
    (desk) => desk.panels.every((panel, i) => desk.panels.slice(i + 1).every((other) => !overlaps(panel.grid, other.grid))),
    'no two panels on one cell',
  );
export type DeskWorkspaceV2 = z.infer<typeof deskWorkspaceV2Schema>;

export const deskWorkspaceSchema = z.union([deskWorkspaceV1Schema, deskWorkspaceV2Schema]);
export type DeskWorkspace = z.infer<typeof deskWorkspaceSchema>;

const V1_PANEL_TYPE = { markets: 'watchlist', chart: 'chart', book: 'depth', trades: 'tape' } as const;
type V1Widget = (typeof DESK_WIDGET_IDS)[number];
type V1Sized = Exclude<V1Widget, 'chart'>;
const V1_PRESET_WIDGETS: Record<(typeof DESK_V1_PRESET_IDS)[number], readonly V1Widget[]> = {
  classic: ['markets', 'chart', 'book'],
  advanced: ['markets', 'chart', 'book', 'trades'],
};
const V1_REFERENCE_REM = 96;
const V1_ROW_HEIGHT = 24;
const CHART_SETTINGS = { orderEntry: 'docked' } as const;

export function readDeskWorkspace(desk: DeskWorkspace): DeskWorkspaceV2 {
  if (desk.v === 2) return desk;
  const remPerColumn = V1_REFERENCE_REM / DESK_GRID_COLUMNS;
  const columns = new Map<V1Widget, number>();
  for (const widget of desk.order) {
    if (widget !== 'chart') columns.set(widget, Math.max(1, Math.round((desk.widths[widget] ?? 0) / remPerColumn)));
  }
  const fixed = () => [...columns.values()].reduce((sum, w) => sum + w, 0);
  while (desk.order.includes('chart') && fixed() > DESK_GRID_COLUMNS - 1) {
    const [widest] = [...columns.entries()].sort((a, b) => b[1] - a[1]);
    if (!widest || widest[1] <= 1) break;
    columns.set(widest[0], widest[1] - 1);
  }
  const chartColumns = DESK_GRID_COLUMNS - fixed();
  let x = 0;
  const panels = desk.order.map((widget): DeskPanel => {
    const w = widget === 'chart' ? chartColumns : (columns.get(widget) ?? 1);
    const settings: DeskPanel['settings'] = widget === 'chart' ? { ...CHART_SETTINGS } : { widthRem: desk.widths[widget] ?? 0 };
    const panel = { id: widget, type: V1_PANEL_TYPE[widget], settings, grid: { x, y: 0, w, h: V1_ROW_HEIGHT } };
    x += w;
    return panel;
  });
  const links = desk.links ? { members: { ...desk.links.members }, groups: { ...desk.links.groups } } : undefined;
  return { v: 2, columns: DESK_GRID_COLUMNS, preset: desk.preset, panels, ...(links ? { links } : {}) };
}

const isV1Preset = (preset: string): preset is (typeof DESK_V1_PRESET_IDS)[number] => DESK_V1_PRESET_IDS.some((known) => known === preset);

const V1_OF_TYPE = new Map<string, V1Widget>(DESK_WIDGET_IDS.map((widget) => [V1_PANEL_TYPE[widget], widget]));

export function legacyDeskOf(desk: DeskWorkspace): DeskWorkspaceV1 | null {
  if (desk.v === 1) return desk;
  const preset = desk.preset;
  if (!preset || !isV1Preset(preset)) return null;
  const row = [...desk.panels].sort((a, b) => a.grid.x - b.grid.x);
  let x = 0;
  const order: V1Widget[] = [];
  const widths: Partial<Record<V1Sized, number>> = {};
  for (const panel of row) {
    const widget = V1_OF_TYPE.get(panel.type);
    if (!widget || panel.id !== widget || panel.grid.y !== 0 || panel.grid.h !== V1_ROW_HEIGHT || panel.grid.x !== x) return null;
    x += panel.grid.w;
    const keys = Object.keys(panel.settings);
    if (widget === 'chart') {
      if (keys.length !== 1 || panel.settings.orderEntry !== CHART_SETTINGS.orderEntry) return null;
    } else {
      const width = panel.settings.widthRem;
      if (keys.length !== 1 || typeof width !== 'number') return null;
      widths[widget] = width;
    }
    order.push(widget);
  }
  if (x !== DESK_GRID_COLUMNS) return null;
  const expected = V1_PRESET_WIDGETS[preset];
  if (order.length !== expected.length || !expected.every((widget) => order.includes(widget))) return null;
  const links = desk.links ? { members: { ...desk.links.members }, groups: { ...desk.links.groups } } : undefined;
  const parsed = deskWorkspaceV1Schema.safeParse({ v: 1, preset, order, widths, ...(links ? { links } : {}) });
  return parsed.success ? parsed.data : null;
}

export const DESK_PERP_ROWS = 24;
export const DESK_PARKED_ROW = 2 * DESK_PERP_ROWS;
const perpGroup = (symbol: string): DeskLinkContext => ({ symbol, venue: 'venue', kind: 'perpetual' });
export const DESK_PERP_PRESETS: Record<DeskPerpPresetId, DeskWorkspaceV2> = {
  trade: {
    v: 2,
    columns: DESK_GRID_COLUMNS,
    preset: 'trade',
    panels: [
      { id: 'chart', type: 'chart', settings: {}, grid: { x: 0, y: 0, w: 12, h: 17 } },
      { id: 'depth', type: 'depth', settings: {}, grid: { x: 12, y: 0, w: 4, h: 17 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 16, y: 0, w: 4, h: 17 } },
      { id: 'tape', type: 'tape', settings: { foldsInto: 'depth' }, grid: { x: 20, y: 0, w: 4, h: 17 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 17, w: 13, h: 7 } },
      { id: 'orders', type: 'orders', settings: { foldsInto: 'positions' }, grid: { x: 13, y: 17, w: 11, h: 7 } },
      { id: 'markets', type: 'watchlist', settings: {}, grid: { x: 0, y: DESK_PARKED_ROW, w: 12, h: DESK_PERP_ROWS } },
      { id: 'account', type: 'account', settings: {}, grid: { x: 12, y: DESK_PARKED_ROW, w: 12, h: DESK_PERP_ROWS } },
    ],
    links: {
      members: {
        chart: 'green',
        depth: 'green',
        order: 'green',
        tape: 'green',
        positions: 'green',
        orders: 'green',
        markets: 'green',
        account: 'green',
      },
      groups: { green: perpGroup('BTC-PERP') },
    },
  },
  'chart-focus': {
    v: 2,
    columns: DESK_GRID_COLUMNS,
    preset: 'chart-focus',
    panels: [
      { id: 'chart', type: 'chart', settings: {}, grid: { x: 0, y: 0, w: 19, h: 19 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 19, w: 19, h: 5 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 19, y: 0, w: 5, h: 24 } },
    ],
    links: { members: { chart: 'green', positions: 'green', order: 'green' }, groups: { green: perpGroup('BTC-PERP') } },
  },
  'two-charts': {
    v: 2,
    columns: DESK_GRID_COLUMNS,
    preset: 'two-charts',
    panels: [
      { id: 'chart', type: 'chart', settings: {}, grid: { x: 0, y: 0, w: 10, h: 18 } },
      { id: 'chart-2', type: 'chart', settings: {}, grid: { x: 10, y: 0, w: 9, h: 18 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 18, w: 19, h: 6 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 19, y: 0, w: 5, h: 24 } },
    ],
    links: {
      members: { chart: 'green', 'chart-2': 'blue', positions: 'green', order: 'green' },
      groups: { green: perpGroup('BTC-PERP'), blue: perpGroup('ETH-PERP') },
    },
  },
  scanner: {
    v: 2,
    columns: DESK_GRID_COLUMNS,
    preset: 'scanner',
    panels: [
      { id: 'asset', type: 'asset', settings: {}, grid: { x: 0, y: 0, w: 6, h: 24 } },
      { id: 'scanner', type: 'scanner', settings: {}, grid: { x: 6, y: 0, w: 8, h: 24 } },
      { id: 'chart', type: 'chart', settings: {}, grid: { x: 14, y: 0, w: 10, h: 24 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 14, y: DESK_PERP_ROWS, w: 10, h: DESK_PERP_ROWS } },
    ],
    links: {
      members: { asset: 'green', scanner: 'green', chart: 'green', order: 'green' },
      groups: { green: perpGroup('BTC-PERP') },
    },
  },
  pnl: {
    v: 2,
    columns: DESK_GRID_COLUMNS,
    preset: 'pnl',
    panels: [
      { id: 'pnl', type: 'pnl', settings: {}, grid: { x: 0, y: 0, w: 11, h: 15 } },
      { id: 'closed-trades', type: 'closed-trades', settings: {}, grid: { x: 11, y: 0, w: 8, h: 15 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 15, w: 19, h: 9 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 19, y: 0, w: 5, h: 24 } },
    ],
    links: {
      members: { pnl: 'green', 'closed-trades': 'green', positions: 'green', order: 'green' },
      groups: { green: perpGroup('BTC-PERP') },
    },
  },
  options: {
    v: 2,
    columns: DESK_GRID_COLUMNS,
    preset: 'options',
    panels: [
      { id: 'account', type: 'account', settings: {}, grid: { x: 0, y: 0, w: 6, h: 12 } },
      { id: 'markets', type: 'watchlist', settings: {}, grid: { x: 0, y: 12, w: 6, h: 12 } },
      { id: 'chart', type: 'chart', settings: {}, grid: { x: 6, y: 0, w: 12, h: 12 } },
      { id: 'chain', type: 'option-chain', settings: {}, grid: { x: 6, y: 12, w: 12, h: 12 } },
      { id: 'orders', type: 'orders', settings: {}, grid: { x: 18, y: 0, w: 6, h: 12 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 18, y: 12, w: 6, h: 12 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 18, y: DESK_PERP_ROWS, w: 6, h: DESK_PERP_ROWS } },
    ],
    links: {
      members: { account: 'green', markets: 'green', chart: 'green', chain: 'green', orders: 'green', positions: 'green', order: 'green' },
      groups: { green: perpGroup('BTC-PERP') },
    },
  },
};

const ACCOUNT_BESIDE_CHART: DeskWorkspaceV2 = {
  v: 2,
  columns: DESK_GRID_COLUMNS,
  preset: 'trade',
  panels: [
    { id: 'account', type: 'account', settings: {}, grid: { x: 0, y: 0, w: 6, h: 10 } },
    { id: 'markets', type: 'watchlist', settings: {}, grid: { x: 0, y: 10, w: 6, h: 14 } },
    { id: 'chart', type: 'chart', settings: {}, grid: { x: 6, y: 0, w: 12, h: DESK_PERP_ROWS } },
    { id: 'orders', type: 'orders', settings: {}, grid: { x: 18, y: 0, w: 6, h: 12 } },
    { id: 'positions', type: 'positions', settings: {}, grid: { x: 18, y: 12, w: 6, h: 12 } },
    { id: 'order', type: 'order-entry', settings: {}, grid: { x: 18, y: DESK_PERP_ROWS, w: 6, h: DESK_PERP_ROWS } },
  ],
  links: {
    members: { account: 'green', markets: 'green', chart: 'green', orders: 'green', positions: 'green', order: 'green' },
    groups: { green: perpGroup('BTC-PERP') },
  },
};

export type DeskListKind = DeskLinkContext['kind'];
export const DESK_SPOT_PRESETS: Record<DeskSpotPresetId, DeskWorkspaceV2> = {
  trade: ACCOUNT_BESIDE_CHART,
  'chart-focus': DESK_PERP_PRESETS['chart-focus'],
};
const SPOT_PRESET_OF: Partial<Record<DeskPerpPresetId, DeskWorkspaceV2>> = DESK_SPOT_PRESETS;
export const deskPresetOf = (preset: DeskPerpPresetId, kind: DeskListKind): DeskWorkspaceV2 =>
  (kind === 'spot' ? SPOT_PRESET_OF[preset] : undefined) ?? DESK_PERP_PRESETS[preset];

const moved = (desk: DeskWorkspaceV2, grids: Record<string, DeskPanel['grid']>): DeskWorkspaceV2 => ({
  ...desk,
  panels: desk.panels.map((panel) => ({ ...panel, grid: grids[panel.id] ?? panel.grid })),
});
const TALL_POSITIONS = moved(ACCOUNT_BESIDE_CHART, {
  orders: { x: 18, y: 0, w: 6, h: 11 },
  positions: { x: 18, y: 11, w: 6, h: 13 },
});
const POSITIONS_UNDER_CHART = moved(ACCOUNT_BESIDE_CHART, {
  chart: { x: 6, y: 0, w: 12, h: 14 },
  positions: { x: 6, y: 14, w: 12, h: 10 },
  order: { x: 18, y: 0, w: 6, h: 18 },
  orders: { x: 18, y: 18, w: 6, h: 6 },
});
const RETIRED_TRADE: Record<DeskListKind, readonly DeskWorkspaceV2[]> = {
  perpetual: [ACCOUNT_BESIDE_CHART, TALL_POSITIONS, POSITIONS_UNDER_CHART],
  spot: [TALL_POSITIONS, POSITIONS_UNDER_CHART],
};
export const retiredPresetsOf = (preset: DeskPerpPresetId, kind: DeskListKind): readonly DeskWorkspaceV2[] =>
  preset === 'trade' ? RETIRED_TRADE[kind] : [];

export const deskLayoutSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(40),
    symbol,
    interval: z.enum(DESK_LAYOUT_INTERVALS),
    desk: deskWorkspaceSchema,
    savedAt: at,
  })
  .strict();
export type SavedDeskLayout = z.infer<typeof deskLayoutSchema>;

export const deletedDeskLayoutSchema = deskLayoutSchema.extend({ deletedAt: at }).strict();
export type DeletedDeskLayout = z.infer<typeof deletedDeskLayoutSchema>;

export const deskPerpLayoutSchema = z
  .object({ id, name: z.string().trim().min(1).max(40), desk: deskWorkspaceV2Schema, savedAt: at })
  .strict();
export type SavedPerpLayout = z.infer<typeof deskPerpLayoutSchema>;

export const deskPerpsSchema = z
  .object({
    layouts: z.array(deskPerpLayoutSchema).max(DESK_LAYOUTS_HARD_MAX),
    active: id.nullable(),
  })
  .strict()
  .refine((perps) => new Set(perps.layouts.map((layout) => layout.id)).size === perps.layouts.length, 'each perp layout id once')
  .refine(
    (perps) => new Set(perps.layouts.map((layout) => layout.name.toLowerCase())).size === perps.layouts.length,
    'each perp layout name once',
  )
  .refine((perps) => perps.active === null || perps.layouts.some((layout) => layout.id === perps.active), 'active names a perp layout');
export type DeskPerpsValue = z.infer<typeof deskPerpsSchema>;

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, one: unknown) =>
    one !== null && typeof one === 'object' && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );
const arrangementOf = (desk: DeskWorkspaceV2) =>
  canonical([desk.panels.map((panel) => [panel.id, panel.type, panel.grid, panel.settings.tables ?? null]), desk.links?.members ?? null]);

export function shippedPresetOf(
  desk: DeskWorkspaceV2,
  presets: readonly DeskPerpPresetId[],
  kind: DeskListKind = 'perpetual',
): DeskPerpPresetId | null {
  const preset = presets.find((one) => one === desk.preset);
  if (preset === undefined) return null;
  const held = arrangementOf(desk);
  return [deskPresetOf(preset, kind), ...retiredPresetsOf(preset, kind)].some((one) => arrangementOf(one) === held) ? preset : null;
}

const madeOn = (list: DeskPerpsValue | undefined, presets: readonly DeskPerpPresetId[], kind: DeskListKind): number => {
  const shipped = new Set<DeskPerpPresetId>();
  let made = 0;
  for (const layout of list?.layouts ?? []) {
    const preset = shippedPresetOf(layout.desk, presets, kind);
    if (preset !== null && !shipped.has(preset)) shipped.add(preset);
    else made += 1;
  }
  return made;
};

export const deskLayoutCount = (value: DeskLayoutsValue): number =>
  value.layouts.length + madeOn(value.perps, DESK_PERP_PRESET_IDS, 'perpetual') + madeOn(value.spot, DESK_SPOT_PRESET_IDS, 'spot');

export const deskLayoutsValueSchema = z
  .object({
    layouts: z.array(deskLayoutSchema).max(DESK_LAYOUTS_HARD_MAX),
    active: id.nullable(),
    deleted: z.array(deletedDeskLayoutSchema).max(DESK_LAYOUTS_DELETED_HARD_MAX),
    defaults: z
      .record(id, id)
      .refine((defaults) => Object.keys(defaults).length <= DESK_DEFAULTS_HARD_MAX, 'too many desks')
      .optional(),
    perps: deskPerpsSchema.optional(),
    spot: deskPerpsSchema.optional(),
  })
  .strict()
  .refine((value) => new Set(value.layouts.map((layout) => layout.id)).size === value.layouts.length, 'each layout id once')
  .refine(
    (value) => new Set(value.layouts.map((layout) => layout.name.toLowerCase())).size === value.layouts.length,
    'each layout name once',
  )
  .refine((value) => value.active === null || value.layouts.some((layout) => layout.id === value.active), 'active names a layout');
export type DeskLayoutsValue = z.infer<typeof deskLayoutsValueSchema>;

export const deskLayoutsPreferenceSchema = z
  .object({ namespace: z.literal(DESK_LAYOUTS_NAMESPACE), version: z.number().int(), value: deskLayoutsValueSchema.nullable() })
  .strict();
export type DeskLayoutsPreference = z.infer<typeof deskLayoutsPreferenceSchema>;

export function defaultLayoutFor(value: DeskLayoutsValue, desk: string): SavedDeskLayout | null {
  const layoutId = value.defaults?.[desk];
  return layoutId === undefined ? null : (value.layouts.find((layout) => layout.id === layoutId) ?? null);
}

export const EMPTY_DESK_LAYOUTS: DeskLayoutsValue = { layouts: [], active: null, deleted: [] };

export function deskLayoutsRequestId(userId: string, ifVersion: number, value: unknown): string {
  return `${DESK_LAYOUTS_NAMESPACE}:${userId.toLowerCase()}:${ifVersion}:${digest(JSON.stringify(value))}`;
}

function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
