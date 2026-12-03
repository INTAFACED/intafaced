/**
 * The perp desk's layouts (/trade/perps): the three presets (Trade, Chart focus, Two charts) and the person's own
 * layouts, created from scratch or from a preset, switched, renamed and deleted, kept on this device as v2 workspaces
 * (`readDeskWorkspace` reads each stored desk, so a v1 desk would load too, and is then refused as one this desk cannot
 * draw). Pure rules, no React: the frame (`PerpsFrame.tsx`) draws a layout from its tree (`treeOf`) and writes every
 * change back through these.
 *
 * A layout is docked columns on the contract's 24-column grid, `DESK_PERP_ROWS` rows high: every border runs the whole
 * length of the part it divides, so the desk is a tree of two-way splits, each border moved in whole grid steps. Saved
 * as it is drawn: a border is exactly where the grid says, with nothing lost between the two.
 *
 * Panel link groups (`../desk/link-groups.ts`) are the workspace's `links`, keyed by panel id. The order's panels (the
 * ticket, its positions and the markets list it is chosen from) are one set on the desk's market: they are always in one
 * group together, and that group's market is the desk's. A chart may join any group or none.
 */
import { z } from 'zod';
import {
  DESK_GRID_COLUMNS,
  DESK_LAYOUTS_HARD_MAX,
  DESK_LINK_COLOURS,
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

/** The panel types this desk draws. */
const PERP_PANEL_TYPES = ['watchlist', 'chart', 'positions', 'order-entry'] as const;
/** The order's panels: drawn on the desk's one market, always linked together. */
const ORDER_SET: readonly string[] = ['watchlist', 'positions', 'order-entry'];

/** The smallest a panel gets, in grid columns or rows (an eighth of the desk, as the borders kept before). */
export const MIN_CELLS = 3;

/** A start from nothing: there is no widget gallery for the beta, so the least a desk trades with, a chart and the order. */
const SCRATCH: DeskWorkspaceV2 = {
  v: 2,
  columns: DESK_GRID_COLUMNS,
  panels: [
    { id: 'chart', type: 'chart', settings: {}, grid: { x: 0, y: 0, w: 19, h: DESK_PERP_ROWS } },
    { id: 'order', type: 'order-entry', settings: {}, grid: { x: 19, y: 0, w: 5, h: DESK_PERP_ROWS } },
  ],
  links: { members: { chart: 'green', order: 'green' }, groups: { green: { symbol: 'BTC-PERP', venue: 'venue', kind: 'perpetual' } } },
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

/** The layouts a device starts with: the three presets. */
export function firstLayouts(names: Record<DeskPerpPresetId, string>, markets: Markets): PerpLayouts {
  return {
    layouts: DESK_PERP_PRESET_IDS.map((preset) => ({ id: preset, name: names[preset], desk: startFrom(preset, markets) })),
    active: DESK_PERP_PRESET_IDS[0],
  };
}

/**
 * The layouts kept on this device, or the first ones when nothing usable is kept. A stored layout this desk cannot draw
 * (a panel type it does not know, no order ticket, a border that crosses a panel) is left out, never redrawn as another.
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
    const desk = readDeskWorkspace(one.desk);
    if (!drawable(desk) || layouts.some((kept) => kept.id === one.id || sameName(kept.name, one.name))) continue;
    layouts.push({ id: one.id, name: one.name, desk });
  }
  if (layouts.length === 0) return first();
  const active = layouts.some((one) => one.id === stored.data.active) ? stored.data.active : layouts[0]!.id;
  return { layouts, active };
}

/** Whether this desk can draw a workspace: known panel types, exactly one order ticket, and docked columns. */
export function drawable(desk: DeskWorkspaceV2): boolean {
  if (!deskWorkspaceV2Schema.safeParse(desk).success) return false;
  if (!desk.panels.every((panel) => PERP_PANEL_TYPES.some((type) => type === panel.type))) return false;
  if (desk.panels.filter((panel) => panel.type === 'order-entry').length !== 1) return false;
  if (!desk.panels.every((panel) => panel.grid.y + panel.grid.h <= DESK_PERP_ROWS)) return false;
  const area = desk.panels.reduce((sum, panel) => sum + panel.grid.w * panel.grid.h, 0);
  return area === DESK_GRID_COLUMNS * DESK_PERP_ROWS && treeOf(desk) !== null;
}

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
  return build(desk.panels, { x: 0, y: 0, w: DESK_GRID_COLUMNS, h: DESK_PERP_ROWS }, '');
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
 * The border at `path` moved to grid line `to`, as far as every panel either side keeps `MIN_CELLS`: the panels that end
 * on it grow or shrink, the ones that start on it move with it; nothing else changes.
 */
export function moveBorder(desk: DeskWorkspaceV2, path: string, to: number): DeskWorkspaceV2 {
  const split = findSplit(treeOf(desk), path);
  if (!split || !Number.isFinite(to)) return desk;
  const cols = split.axis === 'cols';
  const start = (p: DeskPanel) => (cols ? p.grid.x : p.grid.y);
  const size = (p: DeskPanel) => (cols ? p.grid.w : p.grid.h);
  const near = desk.panels.filter((p) => inside(p, split.region));
  const ending = near.filter((p) => start(p) + size(p) === split.at);
  const starting = near.filter((p) => start(p) === split.at);
  const low = Math.max(...ending.map((p) => start(p) + MIN_CELLS));
  const high = Math.min(...starting.map((p) => start(p) + size(p) - MIN_CELLS));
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

/** Every border put back where the layout's preset (or scratch) has it, when it holds the same panels. */
export function resetBorders(desk: DeskWorkspaceV2): DeskWorkspaceV2 {
  const base = baseOf(desk);
  const ids = (d: DeskWorkspaceV2) =>
    d.panels
      .map((p) => p.id)
      .sort()
      .join(' ');
  if (ids(base) !== ids(desk)) return desk;
  return { ...desk, panels: desk.panels.map((p) => ({ ...p, grid: { ...base.panels.find((b) => b.id === p.id)!.grid } })) };
}

const isOrderSet = (panel: DeskPanel) => ORDER_SET.includes(panel.type);
const orderPanel = (desk: DeskWorkspaceV2) => desk.panels.find((panel) => panel.type === 'order-entry')!;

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
