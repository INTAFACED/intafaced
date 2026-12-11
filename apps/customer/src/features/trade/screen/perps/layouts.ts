/**
 * The perp desk's layouts (/trade/perps): the presets (Trade, Chart focus, Two charts, Scanner, P&L, Options) and the person's own
 * layouts, created from scratch or from a preset, switched, renamed and deleted, kept on this device as v2 workspaces
 * (`readDeskWorkspace` reads each stored desk, so a v1 desk would load too, and is then refused as one this desk cannot
 * draw). Pure rules, no React: the frame (`PerpsFrame.tsx`) draws a layout from its tree (`treeOf`) and writes every
 * change back through these.
 *
 * A layout is docked columns on the contract's 24-column grid, `DESK_PERP_ROWS` rows high: every border runs the whole
 * length of the part it divides, so the desk is a tree of two-way splits, each border moved in whole grid steps. Saved
 * as it is drawn: a border is exactly where the grid says, with nothing lost between the two.
 *
 * One panel may sit below the window (from row 24 on, a window high): the last column scrolls to it (`belowOf`).
 *
 * Panel link groups (`../desk/link-groups.ts`) are the workspace's `links`, keyed by panel id. The order's panels (the
 * ticket, its positions and the markets list or scanner it is chosen from) are one set on the desk's market: they are always in one
 * group together, and that group's market is the desk's. A chart may join any group or none.
 */
import { z } from 'zod';
import {
  DESK_GRID_COLUMNS,
  DESK_LAYOUTS_HARD_MAX,
  DESK_LINK_COLOURS,
  DESK_PANELS_HARD_MAX,
  DESK_PERP_PRESETS,
  DESK_PERP_PRESET_IDS,
  DESK_PERP_ROWS,
  deskWorkspaceSchema,
  deskWorkspaceV2Schema,
  readDeskWorkspace,
  type DeskLinkColour,
  type DeskLinkContext,
  type DeskPanel,
  type DeskPerpPresetId,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { createLinkGroups, joinGroup, leaveGroup, type DeskLinks, type PanelId } from '../desk/link-groups';

export { DESK_PERP_PRESET_IDS, type DeskPerpPresetId };

/** The panel types this desk draws, in the gallery's order. */
export const PERP_PANEL_TYPES = [
  'chart',
  'order-entry',
  'positions',
  'orders',
  'watchlist',
  'scanner',
  'asset',
  'depth',
  'tape',
  'account',
  'pnl',
  'closed-trades',
  'option-chain',
  'option-payoff',
  'social',
] as const;
export type PerpPanelType = (typeof PERP_PANEL_TYPES)[number];
/**
 * The panel types a spot desk draws: the scanner, ladder, trades, P&L, closed trades and both options panels read
 * perpetual figures or draw Long and Short, so a spot desk leaves them out. The asset panel draws a spot pair as one
 * (Buy and Sell, no contract), and holds its Who's trading tab, where `/trade/analytics/:pair` opens (issue 14329).
 */
export const SPOT_PANEL_TYPES = [
  'chart',
  'order-entry',
  'positions',
  'orders',
  'watchlist',
  'asset',
  'account',
  'social',
] as const satisfies readonly PerpPanelType[];
/** The spot desk's presets: it opens on Trade (one chart) and offers Chart focus; no Options, Two charts, Scanner or P&L. */
export const DESK_SPOT_PRESET_IDS = ['trade', 'chart-focus'] as const satisfies readonly DeskPerpPresetId[];

/** The market kinds a desk is for: the venue's perpetuals or its spot pairs. */
export type DeskKind = 'perpetual' | 'spot';
/** The panel types a desk of this kind draws, in the gallery's order. */
export const panelTypesOf = (kind: DeskKind): readonly PerpPanelType[] => (kind === 'spot' ? SPOT_PANEL_TYPES : PERP_PANEL_TYPES);
/** The presets a desk of this kind offers, the one it opens on first. */
export const presetIdsOf = (kind: DeskKind): readonly DeskPerpPresetId[] => (kind === 'spot' ? DESK_SPOT_PRESET_IDS : DESK_PERP_PRESET_IDS);
/** The panels on the whole venue account: no market of their own. */
const ACCOUNT_SET: readonly string[] = ['account', 'pnl', 'closed-trades'];
/** The order's panels: drawn on the desk's one market, always linked together, and once each. */
const ORDER_SET: readonly string[] = [
  'watchlist',
  'scanner',
  'asset',
  'positions',
  'orders',
  'order-entry',
  ...ACCOUNT_SET,
  'option-chain',
  'option-payoff',
];
/** The panels that take a whole column at one end of the desk when added, and its width in grid columns. */
const COLUMN: Partial<Record<string, { end: boolean; w: number }>> = {
  watchlist: { end: false, w: 7 },
  scanner: { end: false, w: 8 },
  'order-entry': { end: true, w: 5 },
};
/** The ids the presets give these types, so a panel removed and added again is the same panel. */
const PANEL_ID: Partial<Record<string, string>> = { watchlist: 'markets', 'order-entry': 'order' };

/** The smallest a panel gets, in grid columns or rows (an eighth of the desk, as the borders kept before). */
export const MIN_CELLS = 3;

/** A start from nothing: only the positions and orders, so open ones stay reachable. The gallery opens on it to add the rest. */
const SCRATCH: DeskWorkspaceV2 = {
  v: 2,
  columns: DESK_GRID_COLUMNS,
  panels: [{ id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 0, w: DESK_GRID_COLUMNS, h: DESK_PERP_ROWS } }],
  links: { members: { positions: 'green' }, groups: { green: { symbol: 'BTC-PERP', venue: 'venue', kind: 'perpetual' } } },
};

export interface PerpLayout {
  id: string;
  name: string;
  desk: DeskWorkspaceV2;
}

/** Every layout the person has, and the one shown. */
export interface PerpLayouts {
  layouts: PerpLayout[];
  active: string;
}

/** Where a desk takes its markets from when a layout is made: the desk's own, and another for a second chart's group. */
export interface Markets {
  desk: DeskLinkContext;
  other: DeskLinkContext;
}

export const LAYOUT_NAME_MAX = 40;
const name = z.string().trim().min(1).max(LAYOUT_NAME_MAX);
const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const storedSchema = z
  .object({
    layouts: z
      .array(z.object({ id, name, desk: deskWorkspaceSchema }).strict())
      .min(1)
      .max(DESK_LAYOUTS_HARD_MAX),
    active: id,
  })
  .strict();

const copy = (desk: DeskWorkspaceV2): DeskWorkspaceV2 => JSON.parse(JSON.stringify(desk)) as DeskWorkspaceV2;

/** A fresh workspace from a preset or from scratch, its groups on the desk's market (a second chart's on another). */
export function startFrom(from: DeskPerpPresetId | 'scratch', markets: Markets): DeskWorkspaceV2 {
  const desk = copy(from === 'scratch' ? SCRATCH : DESK_PERP_PRESETS[from]);
  const order = orderColour(desk);
  const groups: DeskLinks['groups'] = {};
  for (const colour of DESK_LINK_COLOURS) {
    if (!desk.links?.groups[colour]) continue;
    groups[colour] = { ...(colour === order ? markets.desk : markets.other) };
  }
  return { ...desk, links: { members: { ...desk.links?.members }, groups } };
}

/** The layouts a device starts with: the presets (the perp desk's unless others are named), on the first of them. */
export function firstLayouts(
  names: Record<DeskPerpPresetId, string>,
  markets: Markets,
  presets: readonly DeskPerpPresetId[] = DESK_PERP_PRESET_IDS,
): PerpLayouts {
  return {
    layouts: presets.map((preset) => ({ id: preset, name: names[preset], desk: startFrom(preset, markets) })),
    active: presets[0] ?? DESK_PERP_PRESET_IDS[0],
  };
}

/**
 * A preset's arrangements before its current one, each panel's grid by its id: a layout kept in one of them, which nobody
 * arranged since, is drawn in the preset's current arrangement (`withCurrentPreset`). Trade's before issue 13097 kept its
 * order ticket below the window with the recent orders over a taller positions; issue 13097's put the chart over the
 * positions and the order ticket over the recent orders, in the window, until the redesign's S01 (issue 13830).
 */
const RETIRED: Partial<Record<DeskPerpPresetId, readonly Record<string, { type: string; grid: DeskPanel['grid'] }>[]>> = {
  trade: [
    {
      account: { type: 'account', grid: { x: 0, y: 0, w: 6, h: 10 } },
      markets: { type: 'watchlist', grid: { x: 0, y: 10, w: 6, h: 14 } },
      chart: { type: 'chart', grid: { x: 6, y: 0, w: 12, h: 24 } },
      orders: { type: 'orders', grid: { x: 18, y: 0, w: 6, h: 11 } },
      positions: { type: 'positions', grid: { x: 18, y: 11, w: 6, h: 13 } },
      order: { type: 'order-entry', grid: { x: 18, y: 24, w: 6, h: 24 } },
    },
    {
      account: { type: 'account', grid: { x: 0, y: 0, w: 6, h: 10 } },
      markets: { type: 'watchlist', grid: { x: 0, y: 10, w: 6, h: 14 } },
      chart: { type: 'chart', grid: { x: 6, y: 0, w: 12, h: 14 } },
      positions: { type: 'positions', grid: { x: 6, y: 14, w: 12, h: 10 } },
      order: { type: 'order-entry', grid: { x: 18, y: 0, w: 6, h: 18 } },
      orders: { type: 'orders', grid: { x: 18, y: 18, w: 6, h: 6 } },
    },
  ],
};

/**
 * A desk still in one of its preset's retired arrangements, with each panel moved to where the preset has it now; its
 * settings, links and markets kept. Any other desk, one the person arranged included, as it is.
 */
export function withCurrentPreset(desk: DeskWorkspaceV2): DeskWorkspaceV2 {
  const preset = DESK_PERP_PRESET_IDS.find((one) => one === desk.preset);
  if (!preset) return desk;
  const current = DESK_PERP_PRESETS[preset];
  const retired = RETIRED[preset]?.find(
    (old) =>
      desk.panels.length === Object.keys(old).length &&
      desk.panels.every((panel) => {
        const was = old[panel.id];
        return was !== undefined && was.type === panel.type && sameGrid(was.grid, panel.grid);
      }),
  );
  if (!retired) return desk;
  const grids = new Map(current.panels.map((panel) => [panel.id, panel]));
  if (!desk.panels.every((panel) => grids.get(panel.id)?.type === panel.type)) return desk;
  return { ...desk, panels: desk.panels.map((panel) => ({ ...panel, grid: { ...grids.get(panel.id)!.grid } })) };
}

/**
 * The layouts kept on this device, or the first ones when nothing usable is kept. A stored layout this desk cannot draw
 * (a panel type it does not know, neither an order ticket nor the positions, a border that crosses a panel) is left out, never redrawn as another.
 */
export function readLayouts<T>(raw: string | null, first: () => T): PerpLayouts | T {
  if (raw === null) return first();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return first();
  }
  const stored = storedSchema.safeParse(parsed);
  if (!stored.success) return first();
  const layouts: PerpLayout[] = [];
  for (const one of stored.data.layouts) {
    const desk = withCurrentPreset(readDeskWorkspace(one.desk));
    if (!drawable(desk) || layouts.some((kept) => kept.id === one.id || sameName(kept.name, one.name))) continue;
    layouts.push({ id: one.id, name: one.name, desk });
  }
  if (layouts.length === 0) return first();
  const active = layouts.some((one) => one.id === stored.data.active) ? stored.data.active : layouts[0]!.id;
  return { layouts, active };
}

/**
 * Whether this desk can draw a workspace: known panel types, at most one order ticket, the positions and orders when there
 * is no ticket (so open orders stay reachable), and docked columns.
 */
export function drawable(desk: DeskWorkspaceV2): boolean {
  if (!deskWorkspaceV2Schema.safeParse(desk).success) return false;
  if (!desk.panels.every((panel) => PERP_PANEL_TYPES.some((type) => type === panel.type))) return false;
  if (desk.panels.filter((panel) => panel.type === 'order-entry').length > 1) return false;
  if (!has(desk, 'order-entry') && !has(desk, 'positions')) return false;
  const below = belowOf(desk);
  const docked = desk.panels.filter((panel) => panel !== below);
  if (below && below.grid.h !== DESK_PERP_ROWS) return false;
  if (!docked.every((panel) => panel.grid.y + panel.grid.h <= DESK_PERP_ROWS)) return false;
  const area = docked.reduce((sum, panel) => sum + panel.grid.w * panel.grid.h, 0);
  return area === DESK_GRID_COLUMNS * DESK_PERP_ROWS && treeOf(desk) !== null;
}

const isBelow = (panel: DeskPanel) => panel.grid.y >= DESK_PERP_ROWS;
/** The panel below the window, a whole window high, that the last column scrolls to; null with none. */
export const belowOf = (desk: DeskWorkspaceV2): DeskPanel | null => desk.panels.find(isBelow) ?? null;

/** What comes after the layout's other panels on a phone, in this order. */
const STACKED_AFTER = ['orders', 'order-entry', 'account', 'watchlist'];

/**
 * The panels one under another, as a phone draws them: the chart first, then the positions and orders, then the account and
 * the markets. A person with a step to take before they can trade (verify, or a wallet: `stepFirst`) has no positions or
 * orders yet, so the account panel, whose main key is that step, comes straight after the chart, in the first screen.
 */
export function stackOf(desk: DeskWorkspaceV2, stepFirst = false): DeskPanel[] {
  const chart = desk.panels.find((panel) => panel.type === 'chart');
  const account = desk.panels.find((panel) => panel.type === 'account');
  const ahead = stepFirst && chart && account ? [chart, account] : [];
  const place = (panel: DeskPanel) => (ahead.includes(panel) ? ahead.indexOf(panel) - ahead.length - 1 : STACKED_AFTER.indexOf(panel.type));
  return [...desk.panels].sort((a, b) => place(a) - place(b) || a.grid.x - b.grid.x || a.grid.y - b.grid.y);
}

/** On a phone the desk shows one part of the layout at a time; these are the parts, in the order its bar lists them. */
const PHONE_TABS = ['chart', 'order', 'book', 'positions', 'markets', 'options'] as const;
export type PhoneTab = (typeof PHONE_TABS)[number];
/** The part each panel type is shown in on a phone; a new panel type fails the type check here until it has one. */
const TAB_OF = {
  chart: 'chart',
  'order-entry': 'order',
  depth: 'book',
  tape: 'book',
  positions: 'positions',
  orders: 'positions',
  account: 'positions',
  pnl: 'positions',
  'closed-trades': 'positions',
  watchlist: 'markets',
  scanner: 'markets',
  asset: 'markets',
  'option-chain': 'options',
  'option-payoff': 'options',
  social: 'markets',
} as const satisfies Record<PerpPanelType, PhoneTab>;
const tabOfType = (type: string): PhoneTab => (TAB_OF as Partial<Record<string, PhoneTab>>)[type] ?? 'positions';

/**
 * The phone's parts that the layout has, in the bar's order, each with its panels in `stackOf`'s order. A person with a
 * step to take before they can trade has the account panel, whose main key is that step, on the chart's part, under it.
 */
export function phoneTabs(desk: DeskWorkspaceV2, stepFirst = false): { tab: PhoneTab; panels: DeskPanel[] }[] {
  const stack = stackOf(desk, stepFirst);
  const chart = stack.find((panel) => panel.type === 'chart');
  const tabOf = (panel: DeskPanel): PhoneTab => (stepFirst && chart && panel.type === 'account' ? 'chart' : tabOfType(panel.type));
  return PHONE_TABS.map((tab) => ({ tab, panels: stack.filter((panel) => tabOf(panel) === tab) })).filter((one) => one.panels.length > 0);
}

/** The part a layout made for one panel opens on: the Scanner layout on its scanner, the Options layout on its chain. */
const LEAD_TAB: Partial<Record<DeskPerpPresetId, PhoneTab>> = { scanner: 'markets', options: 'options' };

type TabsOfDesk = readonly { tab: PhoneTab; panels: readonly DeskPanel[] }[];

/**
 * The part a layout opens on: the part its preset is made for (issue 14541: on a phone the Scanner layout opened on its
 * chart and showed no scanner), else the one holding its scanner (a layout made around a scanner is for scanning,
 * intafaced issues 14560 and 14561), else its chart, else its positions, else its first.
 */
export const firstTab = (tabs: TabsOfDesk, desk?: DeskWorkspaceV2): PhoneTab => {
  const lead = desk ? LEAD_TAB[presetOf(desk) ?? 'trade'] : undefined;
  if (lead && tabs.some((one) => one.tab === lead)) return lead;
  return (
    tabs.find((one) => one.panels.some((panel) => panel.type === 'scanner'))?.tab ??
    (['chart', 'positions'] as const).find((tab) => tabs.some((one) => one.tab === tab)) ??
    tabs[0]?.tab ??
    'chart'
  );
};

/** A phone part the person picked, in the layout they picked it in. */
export type PickedPart = { layout: string; tab: PhoneTab };

/** The part shown: the one picked in this layout while the layout still has it, else the part the layout opens on. */
export const shownTab = (picked: PickedPart | null, layout: string, tabs: TabsOfDesk, desk: DeskWorkspaceV2): PhoneTab =>
  picked && picked.layout === layout && tabs.some((one) => one.tab === picked.tab) ? picked.tab : firstTab(tabs, desk);

/** The part a panel of this type is shown in. */
export const phoneTabOf = (desk: DeskWorkspaceV2, type: string, stepFirst = false): PhoneTab =>
  phoneTabs(desk, stepFirst).find((one) => one.panels.some((panel) => panel.type === type))?.tab ?? tabOfType(type);

const has = (desk: DeskWorkspaceV2, type: string) => desk.panels.some((panel) => panel.type === type);
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const activeLayout = (state: PerpLayouts): PerpLayout => state.layouts.find((one) => one.id === state.active) ?? state.layouts[0]!;

/** A free id for a new layout. */
function freeId(state: PerpLayouts): string {
  for (let n = state.layouts.length + 1; ; n += 1) if (!state.layouts.some((one) => one.id === `layout-${n}`)) return `layout-${n}`;
}

/** A free name: `base`, else `base 2`, `base 3` ... */
export function freeName(layouts: readonly { name: string }[], base: string): string {
  if (!layouts.some((one) => sameName(one.name, base))) return base;
  for (let n = 2; ; n += 1) {
    const name = `${base.slice(0, LAYOUT_NAME_MAX - 4)} ${n}`;
    if (!layouts.some((one) => sameName(one.name, name))) return name;
  }
}

export type Refusal = 'blank' | 'too-long' | 'taken' | 'too-many' | 'last';

/** A new layout from scratch or a preset, named `base` (or `base 2` ...), shown at once. */
export function createLayout(
  state: PerpLayouts,
  from: DeskPerpPresetId | 'scratch',
  base: string,
  markets: Markets,
): PerpLayouts | Refusal {
  if (state.layouts.length >= DESK_LAYOUTS_HARD_MAX) return 'too-many';
  const layout = { id: freeId(state), name: freeName(state.layouts, base), desk: startFrom(from, markets) };
  return { layouts: [...state.layouts, layout], active: layout.id };
}

/** A layout's new name: not blank, not over the limit, and no other layout's (any case). */
export function renameLayout(state: PerpLayouts, layoutId: string, next: string): PerpLayouts | Refusal {
  const trimmed = next.trim();
  if (!trimmed) return 'blank';
  if (trimmed.length > LAYOUT_NAME_MAX) return 'too-long';
  if (state.layouts.some((one) => one.id !== layoutId && sameName(one.name, trimmed))) return 'taken';
  return { ...state, layouts: state.layouts.map((one) => (one.id === layoutId ? { ...one, name: trimmed } : one)) };
}

/** Deletes a layout; the one after it is shown (else the one before). The last layout stays. */
export function deleteLayout(state: PerpLayouts, layoutId: string): PerpLayouts | Refusal {
  const at = state.layouts.findIndex((one) => one.id === layoutId);
  if (at < 0) return state;
  if (state.layouts.length === 1) return 'last';
  const layouts = state.layouts.filter((one) => one.id !== layoutId);
  const active = state.active === layoutId ? (layouts[at] ?? layouts[at - 1])!.id : state.active;
  return { layouts, active };
}

export function switchTo(state: PerpLayouts, layoutId: string): PerpLayouts {
  return state.layouts.some((one) => one.id === layoutId) ? { ...state, active: layoutId } : state;
}

/** The next (1) or previous (-1) layout, wrapping. */
export function cycle(state: PerpLayouts, dir: 1 | -1): PerpLayouts {
  const at = state.layouts.findIndex((one) => one.id === state.active);
  const next = state.layouts[(at + dir + state.layouts.length) % state.layouts.length]!;
  return { ...state, active: next.id };
}

/** The layout at position `n` (from 1); none there, nothing changes. */
export function jump(state: PerpLayouts, n: number): PerpLayouts {
  const layout = state.layouts[n - 1];
  return layout ? { ...state, active: layout.id } : state;
}

/** The shown layout's workspace replaced. */
export function withDesk(state: PerpLayouts, desk: DeskWorkspaceV2): PerpLayouts {
  return { ...state, layouts: state.layouts.map((one) => (one.id === state.active ? { ...one, desk } : one)) };
}

type Region = { x: number; y: number; w: number; h: number };
export type Tree =
  | { kind: 'panel'; panel: DeskPanel }
  | { kind: 'split'; axis: 'cols' | 'rows'; region: Region; at: number; a: Tree; b: Tree; path: string };

const inside = (panel: DeskPanel, r: Region) =>
  panel.grid.x >= r.x && panel.grid.y >= r.y && panel.grid.x + panel.grid.w <= r.x + r.w && panel.grid.y + panel.grid.h <= r.y + r.h;

/**
 * The workspace as two-way splits: the region is cut by the last column border no panel crosses, else the last row
 * border; null when some part of it has no such border (not docked columns).
 */
export function treeOf(desk: DeskWorkspaceV2): Tree | null {
  return build(
    desk.panels.filter((panel) => !isBelow(panel)),
    { x: 0, y: 0, w: DESK_GRID_COLUMNS, h: DESK_PERP_ROWS },
    '',
  );
}

function build(panels: readonly DeskPanel[], r: Region, path: string): Tree | null {
  if (panels.length === 0) return null;
  if (panels.length === 1) {
    const g = panels[0]!.grid;
    return g.x === r.x && g.y === r.y && g.w === r.w && g.h === r.h ? { kind: 'panel', panel: panels[0]! } : null;
  }
  for (const axis of ['cols', 'rows'] as const) {
    const from = axis === 'cols' ? r.x : r.y;
    const size = axis === 'cols' ? r.w : r.h;
    for (let at = from + size - 1; at > from; at -= 1) {
      const start = (p: DeskPanel) => (axis === 'cols' ? p.grid.x : p.grid.y);
      const end = (p: DeskPanel) => start(p) + (axis === 'cols' ? p.grid.w : p.grid.h);
      if (!panels.every((p) => end(p) <= at || start(p) >= at)) continue;
      const before = axis === 'cols' ? { ...r, w: at - r.x } : { ...r, h: at - r.y };
      const after = axis === 'cols' ? { ...r, x: at, w: r.x + r.w - at } : { ...r, y: at, h: r.y + r.h - at };
      const a = build(
        panels.filter((p) => end(p) <= at),
        before,
        `${path}a`,
      );
      const b = build(
        panels.filter((p) => start(p) >= at),
        after,
        `${path}b`,
      );
      return a && b ? { kind: 'split', axis, region: r, at, a, b, path } : null;
    }
  }
  return null;
}

/** A split's two shares (grid cells either side of its border), for the frame's split grid. */
export function sharesOf(split: Extract<Tree, { kind: 'split' }>): [number, number] {
  const from = split.axis === 'cols' ? split.region.x : split.region.y;
  const size = split.axis === 'cols' ? split.region.w : split.region.h;
  return [split.at - from, from + size - split.at];
}

function findSplit(tree: Tree | null, path: string): Extract<Tree, { kind: 'split' }> | null {
  if (!tree || tree.kind !== 'split') return null;
  if (tree.path === path) return tree;
  return findSplit(path.startsWith(`${tree.path}a`) ? tree.a : tree.b, path);
}

/**
 * The least width a panel keeps beside a border, where its own parts need more than `MIN_CELLS`: the length property
 * frame.css gives it (32rem for a spot desk's chart panel, whose chart, ticket strip and book run into each other narrower
 * than that: issue 14563; a perpetual desk's chart panel sets none). The browser resolves it to pixels on the grid.
 */
const LEAST_PANEL_PROPERTY: Partial<Record<string, string>> = { chart: '--pd-least-chart' };

/**
 * The least each panel beside a column border keeps, in grid columns, for a grid `cellPx` wide a column, where
 * `leastPx(property)` reads a `LEAST_PANEL_PROPERTY` in pixels: `MIN_CELLS`, or more for a panel that names one.
 * Unmeasured (no layout, or the property unread), `MIN_CELLS` alone.
 */
export function leastCellsAt(cellPx: number, leastPx: (property: string) => number): (panel: DeskPanel) => number {
  return (panel) => {
    const property = LEAST_PANEL_PROPERTY[panel.type];
    const px = property ? leastPx(property) : 0;
    if (!(px > 0) || !(cellPx > 0)) return MIN_CELLS;
    return Math.max(MIN_CELLS, Math.ceil(px / cellPx));
  };
}

/**
 * The border at `path` moved to grid line `to`, as far as every panel either side keeps its least size (`least`, in grid
 * cells; `MIN_CELLS` when none is given): the panels that end on it grow or shrink, the ones that start on it move with
 * it; nothing else changes. A panel already narrower than its least keeps what it has, never squeezed further.
 */
export function moveBorder(
  desk: DeskWorkspaceV2,
  path: string,
  to: number,
  least: (panel: DeskPanel) => number = () => MIN_CELLS,
): DeskWorkspaceV2 {
  const split = findSplit(treeOf(desk), path);
  if (!split || !Number.isFinite(to)) return desk;
  const cols = split.axis === 'cols';
  const start = (p: DeskPanel) => (cols ? p.grid.x : p.grid.y);
  const size = (p: DeskPanel) => (cols ? p.grid.w : p.grid.h);
  const keeps = (p: DeskPanel) => Math.max(MIN_CELLS, Math.min(least(p), size(p)));
  const near = desk.panels.filter((p) => inside(p, split.region));
  const ending = near.filter((p) => start(p) + size(p) === split.at);
  const starting = near.filter((p) => start(p) === split.at);
  const low = Math.max(...ending.map((p) => start(p) + keeps(p)));
  const high = Math.min(...starting.map((p) => start(p) + size(p) - keeps(p)));
  const at = Math.min(high, Math.max(low, Math.round(to)));
  const d = at - split.at;
  if (d === 0) return desk;
  const panels = desk.panels.map((p) => {
    if (ending.includes(p)) return { ...p, grid: cols ? { ...p.grid, w: p.grid.w + d } : { ...p.grid, h: p.grid.h + d } };
    if (starting.includes(p))
      return { ...p, grid: cols ? { ...p.grid, x: p.grid.x + d, w: p.grid.w - d } : { ...p.grid, y: p.grid.y + d, h: p.grid.h - d } };
    return p;
  });
  return { ...desk, panels };
}

/** The workspace the layout started from: its preset, else a start from scratch. */
function baseOf(desk: DeskWorkspaceV2): DeskWorkspaceV2 {
  return desk.preset && desk.preset in DESK_PERP_PRESETS ? DESK_PERP_PRESETS[desk.preset as DeskPerpPresetId] : SCRATCH;
}

/** One border put back where the layout's preset (or scratch) has it; none there, nothing changes. */
export function resetBorder(desk: DeskWorkspaceV2, path: string): DeskWorkspaceV2 {
  const base = findSplit(treeOf(baseOf(desk)), path);
  return base ? moveBorder(desk, path, base.at) : desk;
}

/** What a layout's Reset can do: put it back as its preset, nothing (it is as its preset), or nothing (it has no preset). */
export type ResetState = 'can' | 'at-preset' | 'scratch';

const presetOf = (desk: DeskWorkspaceV2): DeskPerpPresetId | undefined => DESK_PERP_PRESET_IDS.find((one) => one === desk.preset);

/** Whether a layout made from a preset can be reset to it: it has other panels, or one in another place or size. */
export function resetStateOf(desk: DeskWorkspaceV2): ResetState {
  const preset = presetOf(desk);
  if (!preset) return 'scratch';
  const base = DESK_PERP_PRESETS[preset];
  const same =
    desk.panels.length === base.panels.length &&
    base.panels.every((b) => desk.panels.some((p) => p.id === b.id && p.type === b.type && sameGrid(p.grid, b.grid)));
  return same ? 'at-preset' : 'can';
}

/**
 * A layout made from a preset put back as the preset: its panels, places and sizes, whatever was added, removed, moved or
 * resized since. A panel the preset and the layout share keeps its settings (a chart's interval) and its link group; one
 * the preset gets back joins its preset group, the order's panels the order's group, on the desk's market. A layout with
 * no preset, or one already as its preset, is returned as it is.
 */
export function resetLayout(desk: DeskWorkspaceV2, deskMarket: DeskLinkContext): DeskWorkspaceV2 {
  if (resetStateOf(desk) !== 'can') return desk;
  const base = DESK_PERP_PRESETS[presetOf(desk)!];
  const kept = (b: DeskPanel) => desk.panels.find((p) => p.id === b.id && p.type === b.type);
  const panels = base.panels.map((b) => ({ ...b, settings: { ...(kept(b)?.settings ?? b.settings) }, grid: { ...b.grid } }));
  let links = desk.links ? linksOn(desk, deskMarket) : undefined;
  for (const gone of desk.panels.filter((p) => !panels.some((b) => b.id === p.id && b.type === p.type)))
    if (links) links = leaveGroup(links, gone.id);
  const order = orderColour(desk);
  const presetOrder = orderColour(base);
  for (const back of base.panels.filter((b) => !kept(b))) {
    const colour = base.links?.members[back.id];
    if (colour === undefined) continue;
    const to = isOrderSet(back) || colour === presetOrder ? (order ?? colour) : colour;
    links = joinGroup(links ?? { members: {}, groups: {} }, back.id, to, deskMarket);
  }
  return { ...desk, panels, ...(links ? { links } : {}) };
}

/** Whether a panel shows the whole account, so no market is chosen or linked in it. */
export const onAccount = (panel: DeskPanel) => ACCOUNT_SET.includes(panel.type);
/** Whether a layout holds the options chain, so its chart shows the contract picked there. */
export const holdsOptions = (desk: DeskWorkspaceV2): boolean => has(desk, 'option-chain');
/** Whether a layout's chart opens without its order book: the options chain and the scanner need the chart's whole width. */
export const leavesBookShut = (desk: DeskWorkspaceV2): boolean => has(desk, 'option-chain') || has(desk, 'scanner');

const isOrderSet = (panel: DeskPanel) => ORDER_SET.includes(panel.type);
/** The panel whose group is the order's: the ticket, else the positions (a desk always has one of them). */
const orderPanel = (desk: DeskWorkspaceV2) =>
  (desk.panels.find((panel) => panel.type === 'order-entry') ?? desk.panels.find((panel) => panel.type === 'positions'))!;

/** The colour of the order's group. */
function orderColour(desk: DeskWorkspaceV2): DeskLinkColour | undefined {
  return desk.links?.members[orderPanel(desk).id];
}

/** The market a panel shows: the desk's for the order's panels and every member of their group, else its group's. */
export function marketOf(desk: DeskWorkspaceV2, panel: DeskPanel, deskMarket: DeskLinkContext): DeskLinkContext {
  if (isOrderSet(panel)) return deskMarket;
  const colour = desk.links?.members[panel.id];
  if (colour === undefined)
    return typeof panel.settings.symbol === 'string' ? { ...deskMarket, symbol: panel.settings.symbol } : deskMarket;
  if (colour === orderColour(desk)) return deskMarket;
  return desk.links?.groups[colour] ?? deskMarket;
}

/** What a link change did: the new workspace, and the market the desk (and with it the ticket) moves to, if any. */
export interface LinkChange {
  desk: DeskWorkspaceV2;
  /** The order's group now carries this market: the ticket drops what it prepared and prepares on it. */
  order: DeskLinkContext | null;
}

/** The links with the order's group carrying the desk's market, so a saved layout says what it showed. */
function linksOn(desk: DeskWorkspaceV2, deskMarket: DeskLinkContext): DeskLinks {
  const links = desk.links ?? { members: {}, groups: {} };
  const colour = orderColour(desk);
  return colour ? { ...links, groups: { ...links.groups, [colour]: { ...deskMarket } } } : links;
}

/**
 * A move from one layout to another (a tab, a layout key, a new or a deleted layout). The layout left keeps the desk's
 * market on its order's group, however it was chosen (a panel's search, Markets or the address); `order` names the
 * market the layout shown was left on, when it is not the desk's, so the chart, the ticket and the address go back to it.
 */
export function moveTo(
  held: PerpLayouts,
  next: PerpLayouts,
  deskMarket: DeskLinkContext,
): { state: PerpLayouts; order: DeskLinkContext | null } {
  if (next.active === held.active) return { state: next, order: null };
  const layouts = next.layouts.map((one) =>
    one.id === held.active && orderColour(one.desk) ? { ...one, desk: { ...one.desk, links: linksOn(one.desk, deskMarket) } } : one,
  );
  const shown = activeLayout({ layouts, active: next.active }).desk;
  const colour = orderColour(shown);
  const left = colour ? shown.links?.groups[colour] : undefined;
  return { state: { layouts, active: next.active }, order: left && left.symbol !== deskMarket.symbol ? left : null };
}

/** The market the shown layout was left on, which its order's group carries. */
export function leftOn(state: PerpLayouts): string | null {
  const { desk } = activeLayout(state);
  const colour = orderColour(desk);
  return (colour && desk.links?.groups[colour]?.symbol) ?? null;
}

/** The shown layout, kept on the market the desk is on now; already on it, nothing changes. */
export function showing(state: PerpLayouts, deskMarket: DeskLinkContext): PerpLayouts {
  const left = leftOn(state);
  if (left === null || left === deskMarket.symbol) return state;
  const { desk } = activeLayout(state);
  return withDesk(state, { ...desk, links: linksOn(desk, deskMarket) });
}

/** A chart panel's own settings replaced (its interval and range), every other one kept. */
export function withSettings(desk: DeskWorkspaceV2, panelId: PanelId, settings: DeskPanel['settings']): DeskWorkspaceV2 {
  return { ...desk, panels: desk.panels.map((one) => (one.id === panelId ? { ...one, settings: { ...one.settings, ...settings } } : one)) };
}

/**
 * The parts of a chart that follow the other charts of its link group (J-charts-desk-08 #3): its interval, its crosshair and
 * its dates in view. The market already travels through the link group. Each is off until switched on in a chart's menu.
 */
export const CHART_SYNC_PARTS = ['interval', 'crosshair', 'range'] as const;
export type ChartSyncPart = (typeof CHART_SYNC_PARTS)[number];
export type ChartSync = Record<ChartSyncPart, boolean>;

/** A chart panel's sync switches, as its settings keep them under `sync`; any part not kept on is off. */
export function chartSyncOf(panel: DeskPanel): ChartSync {
  const held = panel.settings.sync;
  const kept = typeof held === 'object' && held !== null && !Array.isArray(held) ? held : {};
  return { interval: kept.interval === true, crosshair: kept.crosshair === true, range: kept.range === true };
}

/** The link group's charts besides this one, in the layout's order; none when it is in no group. */
function groupCharts(desk: DeskWorkspaceV2, panelId: PanelId): DeskPanel[] {
  const colour = desk.links?.members[panelId];
  if (colour === undefined) return [];
  return desk.panels.filter((one) => one.id !== panelId && one.type === 'chart' && desk.links?.members[one.id] === colour);
}

/** The charts that follow this one for a part: those in its link group with the part on, when it has the part on too. */
export function chartFollowers(desk: DeskWorkspaceV2, panelId: PanelId, part: ChartSyncPart): DeskPanel[] {
  const panel = desk.panels.find((one) => one.id === panelId);
  if (!panel || panel.type !== 'chart' || !chartSyncOf(panel)[part]) return [];
  return groupCharts(desk, panelId).filter((one) => chartSyncOf(one)[part]);
}

/** A part's sync switched on or off for a chart and every chart of its link group, so the group follows as one. */
export function withChartSync(desk: DeskWorkspaceV2, panelId: PanelId, part: ChartSyncPart, on: boolean): DeskWorkspaceV2 {
  const joined = new Set([panelId, ...groupCharts(desk, panelId).map((one) => one.id)]);
  return {
    ...desk,
    panels: desk.panels.map((one) =>
      joined.has(one.id) && one.type === 'chart'
        ? { ...one, settings: { ...one.settings, sync: { ...chartSyncOf(one), [part]: on } } }
        : one,
    ),
  };
}

/** A chart's view kept, and its interval and range given to every chart that follows its interval; their other settings kept. */
export function withChartView(desk: DeskWorkspaceV2, panelId: PanelId, settings: DeskPanel['settings']): DeskWorkspaceV2 {
  const followers = chartFollowers(desk, panelId, 'interval');
  const shared = { interval: settings.interval ?? null, range: settings.range ?? null };
  return followers.reduce((next, one) => withSettings(next, one.id, shared), withSettings(desk, panelId, settings));
}

/**
 * A panel joins a group. The order's panels move together; when the group already carries another market, the order
 * follows it. A chart joining takes the group's market (or, first in, gives it its own).
 */
export function joinColour(desk: DeskWorkspaceV2, panelId: PanelId, colour: DeskLinkColour, deskMarket: DeskLinkContext): LinkChange {
  const panel = desk.panels.find((one) => one.id === panelId);
  if (!panel) return { desk, order: null };
  let links = linksOn(desk, deskMarket);
  const own = marketOf(desk, panel, deskMarket);
  const movers = isOrderSet(panel) ? desk.panels.filter(isOrderSet) : [panel];
  for (const mover of movers) links = joinGroup(links, mover.id, colour, own);
  const settings = { ...panel.settings };
  delete settings.symbol;
  const panels = desk.panels.map((one) => (one.id === panelId ? { ...one, settings } : one));
  const next = { ...desk, panels, links };
  const carried = links.groups[colour];
  const order = isOrderSet(panel) && carried && carried.symbol !== deskMarket.symbol ? carried : null;
  return { desk: next, order };
}

/** A chart leaves its group and keeps the market it showed. The order's panels are never in no group. */
export function unlink(desk: DeskWorkspaceV2, panelId: PanelId, deskMarket: DeskLinkContext): DeskWorkspaceV2 {
  const panel = desk.panels.find((one) => one.id === panelId);
  if (!panel || isOrderSet(panel) || desk.links?.members[panelId] === undefined) return desk;
  const shown = marketOf(desk, panel, deskMarket);
  const links = leaveGroup(linksOn(desk, deskMarket), panelId);
  const panels = desk.panels.map((one) => (one.id === panelId ? { ...one, settings: { ...one.settings, symbol: shown.symbol } } : one));
  return { ...desk, panels, links };
}

/**
 * A market chosen in one panel's search: through the live link groups (`createLinkGroups`) it reaches every member of
 * the panel's group and none outside it. When that reaches the order's ticket, `order` names the market the desk moves
 * to, and the ticket drops what it prepared and prepares again. A panel in no group changes only itself.
 */
export function chooseIn(
  desk: DeskWorkspaceV2,
  panelId: PanelId,
  next: DeskLinkContext,
  deskMarket: DeskLinkContext,
): LinkChange & {
  reached: PanelId[];
} {
  const panel = desk.panels.find((one) => one.id === panelId);
  if (!panel) return { desk, order: null, reached: [] };
  if (isOrderSet(panel) && desk.links?.members[panelId] === undefined) return { desk, order: next, reached: [panelId] };
  const groups = createLinkGroups(linksOn(desk, deskMarket));
  let order: DeskLinkContext | null = null;
  groups.subscribe(orderPanel(desk).id, (context) => {
    order = context;
  });
  const reached = groups.change(panelId, next);
  const panels =
    desk.links?.members[panelId] === undefined
      ? desk.panels.map((one) => (one.id === panelId ? { ...one, settings: { ...one.settings, symbol: next.symbol } } : one))
      : desk.panels;
  return { desk: { ...desk, panels, links: groups.links() }, order, reached };
}

type Grid = DeskPanel['grid'];
/** Where a moved panel lands on another: in its place (the two trade places), or docked against one of its sides. */
export type Place = 'swap' | 'start' | 'end' | 'top' | 'bottom';

/** A cell cut in two: the new panel's part on `side`, `share` of it, and what the panel there keeps; null when too small. */
function cut(grid: Grid, side: Exclude<Place, 'swap'>, share = 0.5): { added: Grid; kept: Grid } | null {
  const cols = side === 'start' || side === 'end';
  const size = cols ? grid.w : grid.h;
  if (size < 2 * MIN_CELLS) return null;
  const n = Math.min(size - MIN_CELLS, Math.max(MIN_CELLS, Math.round(size * share)));
  const part = (from: number, length: number): Grid =>
    cols ? { ...grid, x: grid.x + from, w: length } : { ...grid, y: grid.y + from, h: length };
  return side === 'start' || side === 'top'
    ? { added: part(0, n), kept: part(n, size - n) }
    : { added: part(size - n, n), kept: part(0, size - n) };
}

const sameGrid = (a: Grid, b: Grid) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** A panel removed from an otherwise untouched preset goes back exactly where the preset has it. */
function homeOf(desk: DeskWorkspaceV2, type: string): { grid: Grid; panels: DeskPanel[] } | null {
  const base = baseOf(desk);
  const gone = base.panels.find((p) => p.type === type && !desk.panels.some((one) => one.id === p.id));
  if (!gone) return null;
  const left = without(base, gone.id);
  if (left.length !== desk.panels.length) return null;
  if (!left.every((p) => desk.panels.some((one) => one.id === p.id && sameGrid(one.grid, p.grid)))) return null;
  return { grid: gone.grid, panels: desk.panels.map((p) => ({ ...p, grid: base.panels.find((one) => one.id === p.id)!.grid })) };
}

/**
 * Where a new panel of this type goes, with the panels already there making room; null when none can. The markets and the
 * ticket take a column at their end of the desk; the open orders go beside the positions, so the chart over them keeps its
 * height; the chart and the tables take room from the widest panel, the rest from the largest that isn't a chart. The
 * ticket gives way last.
 */
function place(desk: DeskWorkspaceV2, type: string): { grid: Grid; panels: DeskPanel[] } | null {
  const home = homeOf(desk, type);
  if (home) return home;
  const column = COLUMN[type];
  if (column) {
    const { end, w } = column;
    const edge = (p: DeskPanel) => (end ? p.grid.x + p.grid.w === DESK_GRID_COLUMNS : p.grid.x === 0);
    if (desk.panels.every((p) => !edge(p) || p.grid.w - w >= MIN_CELLS))
      return {
        grid: { x: end ? DESK_GRID_COLUMNS - w : 0, y: 0, w, h: DESK_PERP_ROWS },
        panels: desk.panels.map((p) => (edge(p) ? { ...p, grid: { ...p.grid, x: end ? p.grid.x : w, w: p.grid.w - w } } : p)),
      };
  }
  const positions = type === 'orders' ? desk.panels.find((p) => p.type === 'positions') : undefined;
  const beside = positions && cut(positions.grid, 'end');
  if (beside) return { grid: beside.added, panels: desk.panels.map((p) => (p === positions ? { ...p, grid: beside.kept } : p)) };
  const wide = type === 'chart' || type === 'positions' || type === 'orders' || type === 'option-chain';
  const last = (p: DeskPanel) => (p.type === 'order-entry' ? 2 : p.type === 'chart' && !wide ? 1 : 0);
  const size = (p: DeskPanel) => (wide ? p.grid.w * DESK_PERP_ROWS + p.grid.h : p.grid.w * p.grid.h);
  for (const host of desk.panels.filter((p) => !isBelow(p)).sort((a, b) => last(a) - last(b) || size(b) - size(a))) {
    const below = cut(host.grid, 'bottom', wide ? 1 / 3 : 0.5);
    const beside = cut(host.grid, 'end');
    const above = cut(host.grid, 'top', 2 / 3);
    const parts =
      type === 'chart'
        ? host.type === 'chart'
          ? (beside ?? below)
          : (above ?? beside)
        : wide || host.grid.h > host.grid.w
          ? (below ?? beside)
          : (beside ?? below);
    if (parts) return { grid: parts.added, panels: desk.panels.map((p) => (p === host ? { ...p, grid: parts.kept } : p)) };
  }
  return null;
}

/** Why a panel of this type can't be added now: it is on the desk already, or no panel has room to give. */
export function addRefusal(desk: DeskWorkspaceV2, type: PerpPanelType, oneChart = false): 'there' | 'full' | null {
  if (ORDER_SET.includes(type) && has(desk, type)) return 'there';
  if (oneChart && type === 'chart' && has(desk, 'chart')) return 'there';
  return desk.panels.length >= DESK_PANELS_HARD_MAX || place(desk, type) === null ? 'full' : null;
}

/** A panel of this type added, in the order's link group; refused (`addRefusal`), nothing changes. */
export function addPanel(desk: DeskWorkspaceV2, type: PerpPanelType, deskMarket: DeskLinkContext, oneChart = false): DeskWorkspaceV2 {
  const room = addRefusal(desk, type, oneChart) ? null : place(desk, type);
  if (!room) return desk;
  const base = PANEL_ID[type] ?? type;
  let panelId = base;
  for (let n = 2; desk.panels.some((p) => p.id === panelId); n += 1) panelId = `${base}-${n}`;
  const panels = [...room.panels, { id: panelId, type, settings: {}, grid: room.grid }];
  const colour = orderColour(desk);
  return { ...desk, panels, ...(colour ? { links: joinGroup(linksOn(desk, deskMarket), panelId, colour, deskMarket) } : {}) };
}

/** The panels with one taken out: the ones across its border grow into its cells. */
function without(desk: DeskWorkspaceV2, panelId: PanelId): DeskPanel[] {
  const parent = (tree: Tree | null): Extract<Tree, { kind: 'split' }> | null => {
    if (!tree || tree.kind === 'panel') return null;
    const mine = (part: Tree) => part.kind === 'panel' && part.panel.id === panelId;
    return mine(tree.a) || mine(tree.b) ? tree : (parent(tree.a) ?? parent(tree.b));
  };
  const split = parent(treeOf(desk));
  const gone = desk.panels.find((p) => p.id === panelId);
  if (gone && isBelow(gone)) return desk.panels.filter((p) => p !== gone);
  if (!split || !gone) return desk.panels;
  const first = split.a.kind === 'panel' && split.a.panel.id === panelId;
  const cols = split.axis === 'cols';
  return desk.panels
    .filter((p) => p !== gone)
    .map((p) => {
      if (!inside(p, split.region)) return p;
      const { x, y, w, h } = p.grid;
      const touches = first ? (cols ? x : y) === split.at : (cols ? x + w : y + h) === split.at;
      if (!touches) return p;
      if (cols) return { ...p, grid: { ...p.grid, x: first ? gone.grid.x : x, w: w + gone.grid.w } };
      return { ...p, grid: { ...p.grid, y: first ? gone.grid.y : y, h: h + gone.grid.h } };
    });
}

/**
 * Whether a panel can go: never the positions and orders while there is no ticket, so open orders stay reachable, nor the
 * last panel in the window.
 */
export const canRemove = (desk: DeskWorkspaceV2, panelId: PanelId) =>
  (has(desk, 'order-entry') || orderPanel(desk).id !== panelId) &&
  (desk.panels.some((p) => !isBelow(p) && p.id !== panelId) || (orderPanel(desk).id === panelId && !has(desk, 'positions')));

/**
 * A panel removed; the ones beside it take its room. The order ticket takes no order with it: on a desk with no positions
 * panel, the positions and orders are drawn in its place.
 */
export function removePanel(desk: DeskWorkspaceV2, panelId: PanelId, deskMarket: DeskLinkContext): DeskWorkspaceV2 {
  const gone = desk.panels.find((p) => p.id === panelId);
  if (!gone || !canRemove(desk, panelId)) return desk;
  if (gone.type === 'order-entry' && !has(desk, 'positions')) {
    const held = { id: 'positions', type: 'positions', settings: {}, grid: gone.grid };
    const colour = orderColour(desk);
    return {
      ...desk,
      panels: [...desk.panels.filter((p) => p !== gone), held],
      ...(colour ? { links: leaveGroup(joinGroup(linksOn(desk, deskMarket), held.id, colour, deskMarket), panelId) } : {}),
    };
  }
  return { ...desk, panels: without(desk, panelId), ...(desk.links ? { links: leaveGroup(desk.links, panelId) } : {}) };
}

/** A panel moved onto another: docked against its side, or the two trading places (also when a side has no room). */
export function movePanel(desk: DeskWorkspaceV2, panelId: PanelId, targetId: PanelId, to: Place): DeskWorkspaceV2 {
  const moved = desk.panels.find((p) => p.id === panelId);
  const target = desk.panels.find((p) => p.id === targetId);
  if (!moved || !target || moved === target) return desk;
  if (to !== 'swap' && !isBelow(target)) {
    const rest = without(desk, panelId);
    const parts = cut(rest.find((p) => p.id === targetId)!.grid, to);
    if (parts)
      return {
        ...desk,
        panels: desk.panels.map((p) => {
          if (p === moved) return { ...p, grid: parts.added };
          return p === target ? { ...p, grid: parts.kept } : rest.find((one) => one.id === p.id)!;
        }),
      };
  }
  const grids = new Map([
    [panelId, target.grid],
    [targetId, moved.grid],
  ]);
  return { ...desk, panels: desk.panels.map((p) => ({ ...p, grid: grids.get(p.id) ?? p.grid })) };
}

/** The panel next to this one on a side, the one sharing most of its border; null at the desk's edge. */
export function neighbour(desk: DeskWorkspaceV2, panelId: PanelId, side: Exclude<Place, 'swap'>): DeskPanel | null {
  const own = desk.panels.find((p) => p.id === panelId)?.grid;
  if (!own) return null;
  const shared = ({ grid: g }: DeskPanel): number => {
    const down = Math.min(own.y + own.h, g.y + g.h) - Math.max(own.y, g.y);
    const across = Math.min(own.x + own.w, g.x + g.w) - Math.max(own.x, g.x);
    if (side === 'start') return g.x + g.w === own.x ? down : 0;
    if (side === 'end') return own.x + own.w === g.x ? down : 0;
    if (side === 'top') return g.y + g.h === own.y ? across : 0;
    return own.y + own.h === g.y ? across : 0;
  };
  const [next] = desk.panels.filter((p) => shared(p) > 0).sort((a, b) => shared(b) - shared(a));
  return next ?? null;
}
