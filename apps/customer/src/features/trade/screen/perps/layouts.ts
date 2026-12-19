import { z } from 'zod';
import {
  DESK_GRID_COLUMNS,
  DESK_LAYOUTS_HARD_MAX,
  DESK_LINK_COLOURS,
  DESK_PANELS_HARD_MAX,
  DESK_PARKED_ROW,
  DESK_PERP_PRESET_IDS,
  DESK_PERP_ROWS,
  deskPresetOf,
  deskWorkspaceSchema,
  deskWorkspaceV2Schema,
  readDeskWorkspace,
  retiredPresetsOf,
  type DeskLinkColour,
  type DeskLinkContext,
  type DeskPanel,
  type DeskPerpPresetId,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { createLinkGroups, joinGroup, leaveGroup, type DeskLinks, type PanelId } from '../desk/link-groups';

export { DESK_PERP_PRESET_IDS, type DeskPerpPresetId };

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
export const DESK_SPOT_PRESET_IDS = ['trade', 'chart-focus'] as const satisfies readonly DeskPerpPresetId[];

export type DeskKind = 'perpetual' | 'spot';
export const panelTypesOf = (kind: DeskKind): readonly PerpPanelType[] => (kind === 'spot' ? SPOT_PANEL_TYPES : PERP_PANEL_TYPES);
export const presetIdsOf = (kind: DeskKind): readonly DeskPerpPresetId[] => (kind === 'spot' ? DESK_SPOT_PRESET_IDS : DESK_PERP_PRESET_IDS);
const ACCOUNT_SET: readonly string[] = ['account', 'pnl', 'closed-trades'];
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
const COLUMN: Partial<Record<string, { end: boolean; w: number }>> = {
  watchlist: { end: false, w: 7 },
  scanner: { end: false, w: 8 },
  'order-entry': { end: true, w: 5 },
};
const PANEL_ID: Partial<Record<string, string>> = { watchlist: 'markets', 'order-entry': 'order' };

export const MIN_CELLS = 3;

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

export interface PerpLayouts {
  layouts: PerpLayout[];
  active: string;
}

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

export function startFrom(from: DeskPerpPresetId | 'scratch', markets: Markets): DeskWorkspaceV2 {
  const desk = copy(from === 'scratch' ? SCRATCH : deskPresetOf(from, markets.desk.kind));
  const order = orderColour(desk);
  const groups: DeskLinks['groups'] = {};
  for (const colour of DESK_LINK_COLOURS) {
    if (!desk.links?.groups[colour]) continue;
    groups[colour] = { ...(colour === order ? markets.desk : markets.other) };
  }
  return { ...desk, links: { members: { ...desk.links?.members }, groups } };
}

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

export const kindOf = (desk: DeskWorkspaceV2): DeskKind =>
  Object.values(desk.links?.groups ?? {}).some((group) => group?.kind === 'spot') ? 'spot' : 'perpetual';

const samePlaces = (a: DeskWorkspaceV2, b: DeskWorkspaceV2): boolean =>
  a.panels.length === b.panels.length &&
  b.panels.every((one) => a.panels.some((panel) => panel.id === one.id && panel.type === one.type && sameGrid(panel.grid, one.grid)));

export function withCurrentPreset(desk: DeskWorkspaceV2): DeskWorkspaceV2 {
  const preset = presetOf(desk);
  if (!preset || !retiredPresetsOf(preset, kindOf(desk)).some((old) => samePlaces(desk, old))) return desk;
  const current = deskPresetOf(preset, kindOf(desk));
  const held = (one: DeskPanel) => desk.panels.find((panel) => panel.id === one.id && panel.type === one.type);
  if (!desk.panels.every((panel) => current.panels.some((one) => one.id === panel.id && one.type === panel.type))) return desk;
  const colour = orderColour(desk);
  const added = current.panels.filter((one) => !held(one));
  return {
    ...desk,
    panels: current.panels.map((one) => ({ ...one, settings: { ...held(one)?.settings, ...one.settings }, grid: { ...one.grid } })),
    ...(desk.links && colour
      ? { links: { ...desk.links, members: { ...desk.links.members, ...Object.fromEntries(added.map((one) => [one.id, colour])) } } }
      : {}),
  };
}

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

export function drawable(desk: DeskWorkspaceV2): boolean {
  if (!deskWorkspaceV2Schema.safeParse(desk).success) return false;
  if (!desk.panels.every((panel) => PERP_PANEL_TYPES.some((type) => type === panel.type))) return false;
  if (desk.panels.filter((panel) => panel.type === 'order-entry').length > 1) return false;
  if (!has(desk, 'order-entry') && !has(desk, 'positions')) return false;
  const below = belowOf(desk);
  const parked = desk.panels.filter(isParked);
  if (!parked.every((panel) => PARKABLE.includes(panel.type))) return false;
  const docked = desk.panels.filter((panel) => panel !== below && !parked.includes(panel));
  if (below && below.grid.h !== DESK_PERP_ROWS) return false;
  if (!docked.every((panel) => panel.grid.y + panel.grid.h <= DESK_PERP_ROWS)) return false;
  const area = docked.reduce((sum, panel) => sum + panel.grid.w * panel.grid.h, 0);
  return area === DESK_GRID_COLUMNS * DESK_PERP_ROWS && treeOf(desk) !== null;
}

const PARKABLE: readonly string[] = ['watchlist', 'account'];
export const isParked = (panel: DeskPanel) => panel.grid.y >= DESK_PARKED_ROW;
const isBelow = (panel: DeskPanel) => panel.grid.y >= DESK_PERP_ROWS && !isParked(panel);
const isDocked = (panel: DeskPanel) => panel.grid.y < DESK_PERP_ROWS;
export const coreOf = (desk: DeskWorkspaceV2): DeskWorkspaceV2 =>
  desk.panels.some(isParked) ? { ...desk, panels: desk.panels.filter((panel) => !isParked(panel)) } : desk;
export const belowOf = (desk: DeskWorkspaceV2): DeskPanel | null => desk.panels.find(isBelow) ?? null;

const STACKED_AFTER = ['orders', 'order-entry', 'depth', 'tape', 'account', 'watchlist'];

export function stackOf(desk: DeskWorkspaceV2, stepFirst = false): DeskPanel[] {
  const chart = desk.panels.find((panel) => panel.type === 'chart');
  const account = desk.panels.find((panel) => panel.type === 'account');
  const ahead = stepFirst && chart && account ? [chart, account] : [];
  const place = (panel: DeskPanel) => (ahead.includes(panel) ? ahead.indexOf(panel) - ahead.length - 1 : STACKED_AFTER.indexOf(panel.type));
  return [...desk.panels].sort((a, b) => place(a) - place(b) || a.grid.x - b.grid.x || a.grid.y - b.grid.y);
}

const PHONE_TABS = ['chart', 'order', 'book', 'positions', 'markets', 'options'] as const;
export type PhoneTab = (typeof PHONE_TABS)[number];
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

const POSITIONS_LEAD: readonly string[] = ['positions', 'orders'];
const leadsPositions = (panel: DeskPanel) => (POSITIONS_LEAD.includes(panel.type) ? 0 : 1);

const BOOK_IN_CHART: readonly string[] = ['depth', 'tape'];
const keepsBookInChart = (desk: DeskWorkspaceV2) => presetOf(desk) === 'trade' && resetStateOf(desk) === 'at-preset';

export function phoneTabs(desk: DeskWorkspaceV2, stepFirst = false): { tab: PhoneTab; panels: DeskPanel[] }[] {
  const inChart = keepsBookInChart(desk);
  const stack = stackOf(desk, stepFirst).filter((panel) => !inChart || !BOOK_IN_CHART.includes(panel.type));
  const chart = stack.find((panel) => panel.type === 'chart');
  const tabOf = (panel: DeskPanel): PhoneTab => (stepFirst && chart && panel.type === 'account' ? 'chart' : tabOfType(panel.type));
  return PHONE_TABS.map((tab) => {
    const panels = stack.filter((panel) => tabOf(panel) === tab);
    return { tab, panels: tab === 'positions' ? panels.sort((a, b) => leadsPositions(a) - leadsPositions(b)) : panels };
  }).filter((one) => one.panels.length > 0);
}

const LEAD_TAB: Partial<Record<DeskPerpPresetId, PhoneTab>> = { scanner: 'markets', options: 'options' };

type TabsOfDesk = readonly { tab: PhoneTab; panels: readonly DeskPanel[] }[];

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

export type PickedPart = { layout: string; tab: PhoneTab };

export const shownTab = (picked: PickedPart | null, layout: string, tabs: TabsOfDesk, desk: DeskWorkspaceV2): PhoneTab =>
  picked && picked.layout === layout && tabs.some((one) => one.tab === picked.tab) ? picked.tab : firstTab(tabs, desk);

export const phoneTabOf = (desk: DeskWorkspaceV2, type: string, stepFirst = false): PhoneTab =>
  phoneTabs(desk, stepFirst).find((one) => one.panels.some((panel) => panel.type === type))?.tab ?? tabOfType(type);

export type PhoneChart = { desk: DeskWorkspaceV2; added: PanelId; saved: DeskWorkspaceV2 };

export function phoneChartOf(desk: DeskWorkspaceV2, deskMarket: DeskLinkContext): PhoneChart | null {
  if (has(desk, 'chart')) return null;
  const shown = addPanel(desk, 'chart', deskMarket);
  const added = shown.panels.find((panel) => panel.type === 'chart');
  return added ? { desk: shown, added: added.id, saved: desk } : null;
}

export function unshownChart(desk: DeskWorkspaceV2, chart: PhoneChart | null, deskMarket: DeskLinkContext): DeskWorkspaceV2 {
  if (!chart || !desk.panels.some((panel) => panel.id === chart.added)) return desk;
  const kept = desk.panels.filter((panel) => panel.id !== chart.added);
  const saved = new Map(chart.saved.panels.map((panel) => [panel.id, panel.grid]));
  const shown = new Map(chart.desk.panels.map((panel) => [panel.id, panel.grid]));
  const unmoved =
    kept.length === saved.size &&
    kept.every((panel) => {
      const was = shown.get(panel.id);
      return saved.has(panel.id) && was !== undefined && sameGrid(was, panel.grid);
    });
  if (unmoved)
    return {
      ...desk,
      panels: kept.map((panel) => ({ ...panel, grid: saved.get(panel.id)! })),
      ...(desk.links ? { links: leaveGroup(desk.links, chart.added) } : {}),
    };
  const removed = removePanel(desk, chart.added, deskMarket);
  return removed.panels.some((panel) => panel.id === chart.added) ? chart.saved : removed;
}

export const has = (desk: DeskWorkspaceV2, type: string) => desk.panels.some((panel) => panel.type === type);
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const activeLayout = (state: PerpLayouts): PerpLayout => state.layouts.find((one) => one.id === state.active) ?? state.layouts[0]!;

function freeId(state: PerpLayouts): string {
  for (let n = state.layouts.length + 1; ; n += 1) if (!state.layouts.some((one) => one.id === `layout-${n}`)) return `layout-${n}`;
}

export function freeName(layouts: readonly { name: string }[], base: string): string {
  if (!layouts.some((one) => sameName(one.name, base))) return base;
  for (let n = 2; ; n += 1) {
    const name = `${base.slice(0, LAYOUT_NAME_MAX - 4)} ${n}`;
    if (!layouts.some((one) => sameName(one.name, name))) return name;
  }
}

export type Refusal = 'blank' | 'too-long' | 'taken' | 'too-many' | 'last';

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

export function renameLayout(state: PerpLayouts, layoutId: string, next: string): PerpLayouts | Refusal {
  const trimmed = next.trim();
  if (!trimmed) return 'blank';
  if (trimmed.length > LAYOUT_NAME_MAX) return 'too-long';
  if (state.layouts.some((one) => one.id !== layoutId && sameName(one.name, trimmed))) return 'taken';
  return { ...state, layouts: state.layouts.map((one) => (one.id === layoutId ? { ...one, name: trimmed } : one)) };
}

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

export function cycle(state: PerpLayouts, dir: 1 | -1): PerpLayouts {
  const at = state.layouts.findIndex((one) => one.id === state.active);
  const next = state.layouts[(at + dir + state.layouts.length) % state.layouts.length]!;
  return { ...state, active: next.id };
}

export function jump(state: PerpLayouts, n: number): PerpLayouts {
  const layout = state.layouts[n - 1];
  return layout ? { ...state, active: layout.id } : state;
}

export function withDesk(state: PerpLayouts, desk: DeskWorkspaceV2): PerpLayouts {
  return { ...state, layouts: state.layouts.map((one) => (one.id === state.active ? { ...one, desk } : one)) };
}

type Region = { x: number; y: number; w: number; h: number };
export type Split = { kind: 'split'; axis: 'cols' | 'rows'; region: Region; at: number; a: Tree; b: Tree; path: string };
export type Tree = { kind: 'panel'; panel: DeskPanel } | Split;

const inside = (panel: DeskPanel, r: Region) =>
  panel.grid.x >= r.x && panel.grid.y >= r.y && panel.grid.x + panel.grid.w <= r.x + r.w && panel.grid.y + panel.grid.h <= r.y + r.h;

export function treeOf(desk: DeskWorkspaceV2): Tree | null {
  return build(desk.panels.filter(isDocked), { x: 0, y: 0, w: DESK_GRID_COLUMNS, h: DESK_PERP_ROWS }, '');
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

export function sharesOf(split: Split): [number, number] {
  const from = split.axis === 'cols' ? split.region.x : split.region.y;
  const size = split.axis === 'cols' ? split.region.w : split.region.h;
  return [split.at - from, from + size - split.at];
}

function findSplit(tree: Tree | null, path: string): Split | null {
  if (!tree || tree.kind !== 'split') return null;
  if (tree.path === path) return tree;
  return findSplit(path.startsWith(`${tree.path}a`) ? tree.a : tree.b, path);
}

const LEAST_PANEL_PROPERTY: Partial<Record<string, string>> = { chart: '--pd-least-chart' };

export function leastCellsAt(
  cellPx: number,
  leastPx: (property: string) => number,
  widthOf: (panel: DeskPanel) => number | null = () => null,
): (panel: DeskPanel) => number {
  return (panel) => {
    const property = LEAST_PANEL_PROPERTY[panel.type];
    const px = property ? leastPx(property) : 0;
    if (!(px > 0) || !(cellPx > 0)) return MIN_CELLS;
    const width = widthOf(panel);
    return Math.max(MIN_CELLS, width === null ? Math.ceil(px / cellPx) : panel.grid.w - Math.floor((width - px) / cellPx));
  };
}

export function moveBorder(
  desk: DeskWorkspaceV2,
  path: string,
  to: number,
  least: (panel: DeskPanel) => number = () => MIN_CELLS,
): DeskWorkspaceV2 {
  const split = findSplit(treeOf(desk), path);
  return split ? moveSplit(desk, split, to, least) : desk;
}

export function moveSplit(
  desk: DeskWorkspaceV2,
  split: Split,
  to: number,
  least: (panel: DeskPanel) => number = () => MIN_CELLS,
): DeskWorkspaceV2 {
  if (!Number.isFinite(to)) return desk;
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

export function baseOf(desk: DeskWorkspaceV2): DeskWorkspaceV2 {
  const preset = presetOf(desk);
  return preset ? deskPresetOf(preset, kindOf(desk)) : SCRATCH;
}

export function resetBorder(desk: DeskWorkspaceV2, path: string, drawn = (one: DeskWorkspaceV2) => one): DeskWorkspaceV2 {
  const base = findSplit(treeOf(drawn(baseOf(desk))), path);
  const split = findSplit(treeOf(drawn(desk)), path);
  return base && split ? moveSplit(desk, split, base.at) : desk;
}

export type ResetState = 'can' | 'at-preset' | 'scratch';

const presetOf = (desk: DeskWorkspaceV2): DeskPerpPresetId | undefined => DESK_PERP_PRESET_IDS.find((one) => one === desk.preset);

export function resetStateOf(desk: DeskWorkspaceV2): ResetState {
  const preset = presetOf(desk);
  if (!preset) return 'scratch';
  return samePlaces(desk, deskPresetOf(preset, kindOf(desk))) ? 'at-preset' : 'can';
}

export function resetLayout(desk: DeskWorkspaceV2, deskMarket: DeskLinkContext): DeskWorkspaceV2 {
  if (resetStateOf(desk) !== 'can') return desk;
  const base = baseOf(desk);
  const kept = (b: DeskPanel) => desk.panels.find((p) => p.id === b.id && p.type === b.type);
  const panels = base.panels.map((b) => ({ ...b, settings: { ...kept(b)?.settings, ...b.settings }, grid: { ...b.grid } }));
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

export const onAccount = (panel: DeskPanel) => ACCOUNT_SET.includes(panel.type);
export const holdsOptions = (desk: DeskWorkspaceV2): boolean => has(desk, 'option-chain');
export const leavesBookShut = (desk: DeskWorkspaceV2): boolean => has(desk, 'option-chain') || has(desk, 'scanner') || has(desk, 'depth');

const isOrderSet = (panel: DeskPanel) => ORDER_SET.includes(panel.type);
const orderPanel = (desk: DeskWorkspaceV2) =>
  (desk.panels.find((panel) => panel.type === 'order-entry') ?? desk.panels.find((panel) => panel.type === 'positions'))!;

function orderColour(desk: DeskWorkspaceV2): DeskLinkColour | undefined {
  return desk.links?.members[orderPanel(desk).id];
}

export function marketOf(desk: DeskWorkspaceV2, panel: DeskPanel, deskMarket: DeskLinkContext): DeskLinkContext {
  if (isOrderSet(panel)) return deskMarket;
  const colour = desk.links?.members[panel.id];
  if (colour === undefined)
    return typeof panel.settings.symbol === 'string' ? { ...deskMarket, symbol: panel.settings.symbol } : deskMarket;
  if (colour === orderColour(desk)) return deskMarket;
  return desk.links?.groups[colour] ?? deskMarket;
}

export interface LinkChange {
  desk: DeskWorkspaceV2;
  order: DeskLinkContext | null;
}

function linksOn(desk: DeskWorkspaceV2, deskMarket: DeskLinkContext): DeskLinks {
  const links = desk.links ?? { members: {}, groups: {} };
  const colour = orderColour(desk);
  return colour ? { ...links, groups: { ...links.groups, [colour]: { ...deskMarket } } } : links;
}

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

export function leftOn(state: PerpLayouts): string | null {
  const { desk } = activeLayout(state);
  const colour = orderColour(desk);
  return (colour && desk.links?.groups[colour]?.symbol) ?? null;
}

export function showing(state: PerpLayouts, deskMarket: DeskLinkContext): PerpLayouts {
  const left = leftOn(state);
  if (left === null || left === deskMarket.symbol) return state;
  const { desk } = activeLayout(state);
  return withDesk(state, { ...desk, links: linksOn(desk, deskMarket) });
}

export function withSettings(desk: DeskWorkspaceV2, panelId: PanelId, settings: DeskPanel['settings']): DeskWorkspaceV2 {
  return { ...desk, panels: desk.panels.map((one) => (one.id === panelId ? { ...one, settings: { ...one.settings, ...settings } } : one)) };
}

export const CHART_SYNC_PARTS = ['interval', 'crosshair', 'range'] as const;
export type ChartSyncPart = (typeof CHART_SYNC_PARTS)[number];
export type ChartSync = Record<ChartSyncPart, boolean>;

export function chartSyncOf(panel: DeskPanel): ChartSync {
  const held = panel.settings.sync;
  const kept = typeof held === 'object' && held !== null && !Array.isArray(held) ? held : {};
  return { interval: kept.interval === true, crosshair: kept.crosshair === true, range: kept.range === true };
}

function groupCharts(desk: DeskWorkspaceV2, panelId: PanelId): DeskPanel[] {
  const colour = desk.links?.members[panelId];
  if (colour === undefined) return [];
  return desk.panels.filter((one) => one.id !== panelId && one.type === 'chart' && desk.links?.members[one.id] === colour);
}

export function chartFollowers(desk: DeskWorkspaceV2, panelId: PanelId, part: ChartSyncPart): DeskPanel[] {
  const panel = desk.panels.find((one) => one.id === panelId);
  if (!panel || panel.type !== 'chart' || !chartSyncOf(panel)[part]) return [];
  return groupCharts(desk, panelId).filter((one) => chartSyncOf(one)[part]);
}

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

export function withChartView(desk: DeskWorkspaceV2, panelId: PanelId, settings: DeskPanel['settings']): DeskWorkspaceV2 {
  const followers = chartFollowers(desk, panelId, 'interval');
  const shared = { interval: settings.interval ?? null, range: settings.range ?? null };
  return followers.reduce((next, one) => withSettings(next, one.id, shared), withSettings(desk, panelId, settings));
}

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

export function unlink(desk: DeskWorkspaceV2, panelId: PanelId, deskMarket: DeskLinkContext): DeskWorkspaceV2 {
  const panel = desk.panels.find((one) => one.id === panelId);
  if (!panel || isOrderSet(panel) || desk.links?.members[panelId] === undefined) return desk;
  const shown = marketOf(desk, panel, deskMarket);
  const links = leaveGroup(linksOn(desk, deskMarket), panelId);
  const panels = desk.panels.map((one) => (one.id === panelId ? { ...one, settings: { ...one.settings, symbol: shown.symbol } } : one));
  return { ...desk, panels, links };
}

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
export type Place = 'swap' | 'start' | 'end' | 'top' | 'bottom';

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

function homeOf(desk: DeskWorkspaceV2, type: string): { grid: Grid; panels: DeskPanel[] } | null {
  const base = coreOf(baseOf(desk));
  const gone = base.panels.find((p) => p.type === type && !desk.panels.some((one) => one.id === p.id));
  if (!gone) return null;
  const left = without(base, gone.id);
  if (left.length !== desk.panels.length) return null;
  if (!left.every((p) => desk.panels.some((one) => one.id === p.id && sameGrid(one.grid, p.grid)))) return null;
  return { grid: gone.grid, panels: desk.panels.map((p) => ({ ...p, grid: base.panels.find((one) => one.id === p.id)!.grid })) };
}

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

export function addRefusal(desk: DeskWorkspaceV2, type: PerpPanelType, oneChart = false): 'there' | 'full' | null {
  const core = coreOf(desk);
  if (ORDER_SET.includes(type) && has(core, type)) return 'there';
  if (oneChart && type === 'chart' && has(desk, 'chart')) return 'there';
  return desk.panels.length >= DESK_PANELS_HARD_MAX || place(core, type) === null ? 'full' : null;
}

export function addPanel(desk: DeskWorkspaceV2, type: PerpPanelType, deskMarket: DeskLinkContext, oneChart = false): DeskWorkspaceV2 {
  const room = addRefusal(desk, type, oneChart) ? null : place(coreOf(desk), type);
  if (!room) return desk;
  const parked = desk.panels.filter(isParked);
  const waiting = parked.find((panel) => panel.type === type);
  if (waiting)
    return { ...desk, panels: [...room.panels, { ...waiting, grid: room.grid }, ...parked.filter((panel) => panel !== waiting)] };
  const base = PANEL_ID[type] ?? type;
  let panelId = base;
  for (let n = 2; desk.panels.some((p) => p.id === panelId); n += 1) panelId = `${base}-${n}`;
  const panels = [...room.panels, { id: panelId, type, settings: {}, grid: room.grid }, ...parked];
  const colour = orderColour(desk);
  return { ...desk, panels, ...(colour ? { links: joinGroup(linksOn(desk, deskMarket), panelId, colour, deskMarket) } : {}) };
}

export function without(desk: DeskWorkspaceV2, panelId: PanelId): DeskPanel[] {
  const parent = (tree: Tree | null): Split | null => {
    if (!tree || tree.kind === 'panel') return null;
    const mine = (part: Tree) => part.kind === 'panel' && part.panel.id === panelId;
    return mine(tree.a) || mine(tree.b) ? tree : (parent(tree.a) ?? parent(tree.b));
  };
  const split = parent(treeOf(desk));
  const gone = desk.panels.find((p) => p.id === panelId);
  if (gone && !isDocked(gone)) return desk.panels.filter((p) => p !== gone);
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

export const canRemove = (desk: DeskWorkspaceV2, panelId: PanelId) =>
  (has(desk, 'order-entry') || orderPanel(desk).id !== panelId) &&
  (desk.panels.some((p) => isDocked(p) && p.id !== panelId) || (orderPanel(desk).id === panelId && !has(desk, 'positions')));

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
  const left = without(desk, panelId);
  const parks = isParked(gone) ? undefined : baseOf(desk).panels.find((p) => isParked(p) && p.id === gone.id && p.type === gone.type);
  if (parks) return { ...desk, panels: [...left, { ...gone, grid: { ...parks.grid } }] };
  return { ...desk, panels: left, ...(desk.links ? { links: leaveGroup(desk.links, panelId) } : {}) };
}

export function movePanel(desk: DeskWorkspaceV2, panelId: PanelId, targetId: PanelId, to: Place): DeskWorkspaceV2 {
  const moved = desk.panels.find((p) => p.id === panelId);
  const target = desk.panels.find((p) => p.id === targetId);
  if (!moved || !target || moved === target || isParked(moved) !== isParked(target)) return desk;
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
  const beside = desk.panels.filter((p) => isParked(p) === own.y >= DESK_PARKED_ROW);
  const [next] = beside.filter((p) => shared(p) > 0).sort((a, b) => shared(b) - shared(a));
  return next ?? null;
}
