// The perp desk's layouts: the presets drawn as docked columns on the 24-column grid with nothing lost,
// borders moved in grid steps, the person's own layouts (create, switch, rename, delete) kept on the device as v2, and
// link groups keyed by panel id: a symbol change reaches only its group, and one that reaches the ticket moves the desk.
import { describe, expect, it } from 'vitest';
import {
  DESK_GRID_COLUMNS,
  DESK_PERP_PRESETS,
  deskLayoutSchema,
  type DeskLinkContext,
  type DeskWorkspaceV1,
} from '@intafaced/contracts/desk-layouts-preferences';
import {
  activeLayout,
  addPanel,
  firstTab,
  phoneTabOf,
  phoneTabs,
  addRefusal,
  belowOf,
  canRemove,
  chooseIn,
  createLayout,
  cycle,
  deleteLayout,
  DESK_PERP_PRESET_IDS,
  DESK_SPOT_PRESET_IDS,
  drawable,
  firstLayouts,
  joinColour,
  jump,
  marketOf,
  leastCellsAt,
  MIN_CELLS,
  moveBorder,
  movePanel,
  neighbour,
  PERP_PANEL_TYPES,
  panelTypesOf,
  presetIdsOf,
  readLayouts,
  withCurrentPreset,
  removePanel,
  renameLayout,
  resetBorder,
  resetLayout,
  resetStateOf,
  sharesOf,
  stackOf,
  startFrom,
  switchTo,
  treeOf,
  unlink,
  type PerpLayouts,
  type Tree,
} from './layouts';
// shownTab is new with the fix for issue 14541: read through the module so this file loads on the code before it.
import * as layouts from './layouts';

const ctx = (symbol: string): DeskLinkContext => ({ symbol, venue: 'hyperliquid', kind: 'perpetual' });
const BTC = ctx('BTC-PERP');
const ETH = ctx('ETH-PERP');
const SOL = ctx('SOL-PERP');
const MARKETS = { desk: BTC, other: ETH };
const NAMES = {
  trade: 'Trade',
  'chart-focus': 'Chart focus',
  'two-charts': 'Two charts',
  scanner: 'Scanner',
  pnl: 'P&L',
  options: 'Options',
};
const first = () => firstLayouts(NAMES, MARKETS);
const ok = <T>(value: T | string): T => {
  if (typeof value === 'string') throw new Error(`refused: ${value}`);
  return value;
};

/** The tree as text: `cols@18(cols@6(rows@10(account,markets),rows@14(chart,positions)),rows@18(order,orders))`. */
function shape(tree: Tree | null): string {
  if (!tree) return 'none';
  if (tree.kind === 'panel') return tree.panel.id;
  return `${tree.axis}@${tree.at}(${shape(tree.a)},${shape(tree.b)})`;
}

const panel = (desk: (typeof DESK_PERP_PRESETS)['trade'], id: string) => desk.panels.find((one) => one.id === id)!;

describe("the perp desk's presets as docked columns", () => {
  it('each preset is a tree of borders that run the whole length of what they divide', () => {
    expect(shape(treeOf(DESK_PERP_PRESETS.trade))).toBe('cols@18(cols@6(rows@10(account,markets),chart),rows@12(orders,positions))');
    // Trade's, Scanner's and Options' ticket waits below the window, where the last column scrolls to it; an order opens
    // it over the desk (issues 13097, 13830).
    for (const id of ['trade', 'scanner', 'options'] as const) expect(belowOf(DESK_PERP_PRESETS[id])?.id).toBe('order');
    for (const id of ['chart-focus', 'two-charts', 'pnl'] as const) expect(belowOf(DESK_PERP_PRESETS[id])).toBeNull();
    expect(shape(treeOf(DESK_PERP_PRESETS['chart-focus']))).toBe('cols@19(rows@19(chart,positions),order)');
    expect(shape(treeOf(DESK_PERP_PRESETS['two-charts']))).toBe('cols@19(rows@18(cols@10(chart,chart-2),positions),order)');
    expect(shape(treeOf(DESK_PERP_PRESETS.scanner))).toBe('cols@14(cols@6(asset,scanner),chart)');
    expect(shape(treeOf(DESK_PERP_PRESETS.pnl))).toBe('cols@19(rows@15(cols@11(pnl,closed-trades),positions),order)');
    expect(shape(treeOf(DESK_PERP_PRESETS.options))).toBe(
      'cols@18(cols@6(rows@12(account,markets),rows@12(chart,chain)),rows@12(orders,positions))',
    );
    for (const id of DESK_PERP_PRESET_IDS) expect(drawable(DESK_PERP_PRESETS[id]), id).toBe(true);
  });

  it("maps the desk's docked columns onto the 24-column grid without loss: each split's shares are whole grid cells that sum to its part", () => {
    const tree = treeOf(DESK_PERP_PRESETS.trade)!;
    if (tree.kind !== 'split' || tree.a.kind !== 'split' || tree.b.kind !== 'split') throw new Error('shape');
    if (tree.a.a.kind !== 'split') throw new Error('shape');
    // The last column beside the rest, the account's beside the chart, the account over the markets, the recent orders
    // over the positions, each half of the last column (the redesign's S01).
    expect(sharesOf(tree)).toEqual([18, 6]);
    expect(sharesOf(tree.a)).toEqual([6, 12]);
    expect(sharesOf(tree.a.a)).toEqual([10, 14]);
    expect(sharesOf(tree.b)).toEqual([12, 12]);
    // Drawn and stored are the same numbers: each panel's grid is exactly the cells its split shares give it.
    expect(panel(DESK_PERP_PRESETS.trade, 'chart').grid).toEqual({ x: 6, y: 0, w: 12, h: 24 });
    expect(panel(DESK_PERP_PRESETS.trade, 'orders').grid).toEqual({ x: 18, y: 0, w: 6, h: 12 });
    expect(panel(DESK_PERP_PRESETS.trade, 'positions').grid).toEqual({ x: 18, y: 12, w: 6, h: 12 });
    expect(panel(DESK_PERP_PRESETS.trade, 'order').grid).toEqual({ x: 18, y: 24, w: 6, h: 24 });
    expect(sharesOf(tree)[0] + sharesOf(tree)[1]).toBe(DESK_GRID_COLUMNS);
  });

  it('a workspace whose border would cross a panel is not drawable', () => {
    const crossed = {
      ...DESK_PERP_PRESETS.trade,
      panels: [
        { id: 'chart', type: 'chart', settings: {}, grid: { x: 0, y: 0, w: 12, h: 12 } },
        { id: 'markets', type: 'watchlist', settings: {}, grid: { x: 12, y: 0, w: 12, h: 18 } },
        { id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 12, w: 12, h: 12 } },
        { id: 'order', type: 'order-entry', settings: {}, grid: { x: 12, y: 18, w: 12, h: 6 } },
      ],
      links: undefined,
    };
    // A pinwheel: chart over positions on the left meets markets over order on the right at different rows; still docked.
    expect(drawable(crossed)).toBe(true);
    const pinwheel = {
      ...crossed,
      panels: [
        { id: 'chart', type: 'chart', settings: {}, grid: { x: 0, y: 0, w: 16, h: 8 } },
        { id: 'markets', type: 'watchlist', settings: {}, grid: { x: 16, y: 0, w: 8, h: 16 } },
        { id: 'order', type: 'order-entry', settings: {}, grid: { x: 8, y: 16, w: 16, h: 8 } },
        { id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 8, w: 8, h: 16 } },
        { id: 'chart-2', type: 'chart', settings: {}, grid: { x: 8, y: 8, w: 8, h: 8 } },
      ],
      links: undefined,
    };
    expect(treeOf(pinwheel)).toBeNull();
    expect(drawable(pinwheel)).toBe(false);
    // A panel type this desk does not draw is not drawable either, nor a desk with neither the ticket nor the positions.
    const retype = (types: Record<string, string>) => ({
      ...DESK_PERP_PRESETS.trade,
      panels: DESK_PERP_PRESETS.trade.panels.map((p) => ({ ...p, type: types[p.id] ?? p.type })),
    });
    expect(drawable(retype({ markets: 'news' }))).toBe(false);
    expect(drawable(retype({ order: 'chart' }))).toBe(true);
    expect(drawable(retype({ order: 'chart', positions: 'chart' }))).toBe(false);
    expect(drawable(retype({ markets: 'order-entry' }))).toBe(false);
  });
});

describe('borders', () => {
  const trade = DESK_PERP_PRESETS.trade;

  it('move in whole grid steps: the panels ending on the border grow, the ones starting on it move with it, nothing else', () => {
    const moved = moveBorder(trade, '', 17);
    expect(panel(moved, 'orders').grid).toEqual({ x: 17, y: 0, w: 7, h: 12 });
    expect(panel(moved, 'positions').grid).toEqual({ x: 17, y: 12, w: 7, h: 12 });
    expect(panel(moved, 'chart').grid).toEqual({ x: 6, y: 0, w: 11, h: 24 });
    for (const id of ['account', 'markets']) expect(panel(moved, id).grid).toEqual(panel(trade, id).grid);
    // A drag lands on the nearest grid line.
    expect(panel(moveBorder(trade, '', 16.6), 'orders').grid.x).toBe(17);
    // The rows border, inside the last column.
    expect(panel(moveBorder(trade, 'b', 8), 'positions').grid).toEqual({ x: 18, y: 8, w: 6, h: 16 });
    // The rows border under the account.
    expect(panel(moveBorder(trade, 'aa', 12), 'markets').grid).toEqual({ x: 0, y: 12, w: 6, h: 12 });
  });

  it('never leave a panel under its least size, and a border that goes nowhere changes nothing', () => {
    expect(panel(moveBorder(trade, '', 30), 'orders').grid.w).toBe(MIN_CELLS);
    // The last column's border to the start stops where the chart keeps its least size.
    expect(panel(moveBorder(trade, '', 0), 'chart').grid.w).toBe(MIN_CELLS);
    expect(panel(moveBorder(trade, 'a', -5), 'markets').grid.w).toBe(MIN_CELLS);
    expect(moveBorder(trade, '', 18)).toBe(trade);
    expect(moveBorder(trade, 'zz', 3)).toBe(trade);
    expect(moveBorder(trade, '', Number.NaN)).toBe(trade);
    expect(moveBorder(trade, '', Number.POSITIVE_INFINITY)).toBe(trade);
    for (const to of [-10, 0, 7, 12, 30]) expect(drawable(moveBorder(trade, '', to))).toBe(true);
  });

  it("keep a panel's least width in this window's grid columns, and never squeeze one already under it (#14563)", () => {
    // 1440 wide: a column 60px; the chart's least, 32rem, resolves to 448px at the desk's 14px rem: 8 columns, so the
    // order column's border stops at 14.
    const at1440 = leastCellsAt(60, (property) => (property === '--pd-least-chart' ? 448 : 0));
    expect(at1440(panel(trade, 'chart'))).toBe(8);
    expect(at1440(panel(trade, 'orders'))).toBe(MIN_CELLS);
    expect(panel(moveBorder(trade, '', 0, at1440), 'chart').grid.w).toBe(8);
    // Unmeasured, or the property unread, the least is MIN_CELLS, as before.
    expect(leastCellsAt(0, () => 448)(panel(trade, 'chart'))).toBe(MIN_CELLS);
    expect(leastCellsAt(60, () => 0)(panel(trade, 'chart'))).toBe(MIN_CELLS);
    // A chart already narrower than its least (a small window) stays as it is pressed smaller, and still grows.
    const narrow = moveBorder(trade, '', 10);
    expect(panel(moveBorder(narrow, '', 9, at1440), 'chart').grid.w).toBe(4);
    expect(panel(moveBorder(narrow, '', 11, at1440), 'chart').grid.w).toBe(5);
  });

  it('one is put back where the preset has it, or all of them', () => {
    const moved = moveBorder(moveBorder(trade, '', 15), 'a', 7);
    expect(panel(resetBorder(moved, ''), 'orders').grid.x).toBe(18);
    expect(panel(resetBorder(moved, ''), 'markets').grid.w).toBe(7);
    expect(resetLayout(moved, BTC).panels).toEqual(trade.panels);
  });

  it('Reset layout puts a preset back after a panel was added, one removed, one moved and a border dragged (#13358)', () => {
    // The beta's walk: Chart focus, a border dragged, then the ladder added; Reset stayed greyed out for good.
    const focus = startFrom('chart-focus', MARKETS);
    const dragged = moveBorder(focus, '', 16);
    expect(resetStateOf(dragged)).toBe('can');
    const ladder = addPanel(dragged, 'depth', BTC);
    expect(ladder.panels.map((p) => p.id)).toContain('depth');
    expect(resetStateOf(ladder)).toBe('can');
    const back = resetLayout(ladder, BTC);
    expect(back.panels.map(({ id, type, grid }) => ({ id, type, grid }))).toEqual(
      DESK_PERP_PRESETS['chart-focus'].panels.map(({ id, type, grid }) => ({ id, type, grid })),
    );
    expect(back.links).toEqual(focus.links);
    expect(resetStateOf(back)).toBe('at-preset');
    expect(resetLayout(back, BTC)).toBe(back);

    // All four on Trade: a panel added, one removed, one moved and a border dragged; the chart keeps its own settings.
    let desk = startFrom('trade', MARKETS);
    desk = { ...desk, panels: desk.panels.map((p) => (p.id === 'chart' ? { ...p, settings: { interval: '4h' } } : p)) };
    desk = addPanel(desk, 'tape', BTC);
    desk = removePanel(desk, 'markets', BTC);
    desk = movePanel(desk, 'orders', 'chart', 'swap');
    desk = moveBorder(desk, '', 15);
    const reset = resetLayout(desk, BTC);
    expect(reset.panels.map(({ id, type, grid }) => ({ id, type, grid }))).toEqual(
      DESK_PERP_PRESETS.trade.panels.map(({ id, type, grid }) => ({ id, type, grid })),
    );
    expect(reset.panels.find((p) => p.id === 'chart')!.settings).toEqual({ interval: '4h' });
    expect(reset.links!.members).toEqual(DESK_PERP_PRESETS.trade.links!.members);
    expect(reset.links!.groups.green).toEqual(BTC);
    expect(drawable(reset)).toBe(true);
  });

  it("Reset layout brings back Two charts' second chart in its own group, and the order ticket on the desk's market", () => {
    let desk = startFrom('two-charts', MARKETS);
    desk = removePanel(desk, 'chart-2', BTC);
    desk = removePanel(desk, 'order', BTC);
    expect(desk.links!.groups.blue).toBeUndefined();
    const reset = resetLayout(desk, SOL);
    expect(reset.panels.map((p) => p.id).sort()).toEqual(['chart', 'chart-2', 'order', 'positions']);
    expect(reset.links!.members).toEqual(DESK_PERP_PRESETS['two-charts'].links!.members);
    expect(reset.links!.groups.green).toEqual(SOL);
    expect(
      marketOf(
        reset,
        reset.panels.find((p) => p.id === 'order')!,
        SOL,
      ),
    ).toEqual(SOL);
  });

  it('Reset layout says why it can do nothing: the layout is as its preset, or it started from scratch', () => {
    for (const preset of DESK_PERP_PRESET_IDS) expect(resetStateOf(startFrom(preset, MARKETS))).toBe('at-preset');
    const scratch = addPanel(startFrom('scratch', MARKETS), 'chart', BTC);
    expect(resetStateOf(scratch)).toBe('scratch');
    expect(resetLayout(scratch, BTC)).toBe(scratch);
  });
});

describe("the person's own layouts", () => {
  it("a device starts with the presets, Trade shown, each on the desk market (Two charts' second chart on another)", () => {
    const state = first();
    expect(state.layouts.map((one) => [one.id, one.name])).toEqual([
      ['trade', 'Trade'],
      ['chart-focus', 'Chart focus'],
      ['two-charts', 'Two charts'],
      ['scanner', 'Scanner'],
      ['pnl', 'P&L'],
      ['options', 'Options'],
    ]);
    expect(activeLayout(state).id).toBe('trade');
    const two = state.layouts[2]!.desk;
    expect(marketOf(two, panel(two, 'chart'), BTC)).toEqual(BTC);
    expect(marketOf(two, panel(two, 'chart-2'), BTC)).toEqual(ETH);
  });

  it('create from a preset or from scratch, switch, rename and delete', () => {
    let state: PerpLayouts = first();
    state = ok(createLayout(state, 'two-charts', 'Two charts', MARKETS));
    expect(activeLayout(state)).toMatchObject({ id: 'layout-7', name: 'Two charts 2' });
    expect(activeLayout(state).desk.preset).toBe('two-charts');
    state = ok(createLayout(state, 'scratch', 'New layout', MARKETS));
    expect(activeLayout(state).name).toBe('New layout');
    expect(shape(treeOf(activeLayout(state).desk))).toBe('positions');
    state = switchTo(state, 'chart-focus');
    expect(state.active).toBe('chart-focus');
    expect(cycle(state, 1).active).toBe('two-charts');
    expect(cycle(cycle(state, -1), -1).active).toBe('layout-8');
    expect(jump(state, 7).active).toBe('layout-7');
    expect(jump(state, 9)).toBe(state);
    // Rename: trimmed; blank, too long or another's name (any case) is refused and nothing changes.
    expect(renameLayout(state, 'layout-7', '  Scalp ')).toMatchObject({
      layouts: expect.arrayContaining([expect.objectContaining({ id: 'layout-7', name: 'Scalp' })]),
    });
    expect(renameLayout(state, 'layout-7', '   ')).toBe('blank');
    expect(renameLayout(state, 'layout-7', 'x'.repeat(41))).toBe('too-long');
    expect(renameLayout(state, 'layout-7', 'trade')).toBe('taken');
    expect(ok(renameLayout(state, 'trade', 'TRADE')).layouts[0]!.name).toBe('TRADE');
    // Delete: the next one is shown; the last layout stays.
    const shownDeleted = ok(deleteLayout(switchTo(state, 'chart-focus'), 'chart-focus'));
    expect(shownDeleted.active).toBe('two-charts');
    expect(ok(deleteLayout(switchTo(state, 'layout-8'), 'layout-8')).active).toBe('layout-7');
    let one: PerpLayouts | string = state;
    for (const id of ['trade', 'chart-focus', 'two-charts', 'scanner', 'pnl', 'options', 'layout-7'])
      one = ok(deleteLayout(one as PerpLayouts, id));
    expect(deleteLayout(one as PerpLayouts, 'layout-8')).toBe('last');
  });

  it('kept on the device as v2 and read back as it was; a layout this desk cannot draw is left out, never redrawn as another', () => {
    const state = switchTo(ok(createLayout(first(), 'chart-focus', 'Chart focus', MARKETS)), 'two-charts');
    const stored = JSON.stringify(state);
    expect(readLayouts(stored, first)).toEqual(state);
    // Every stored desk is a saved layout's desk, as the account contract reads it.
    for (const one of state.layouts)
      expect(deskLayoutSchema.safeParse({ ...one, symbol: 'BTC-PERP', interval: '1h', savedAt: '2026-12-01T00:00:00Z' }).success).toBe(
        true,
      );
    const v1: DeskWorkspaceV1 = { v: 1, preset: 'classic', order: ['markets', 'chart', 'book'], widths: { markets: 13.5, book: 16.5 } };
    const mixed = { ...state, layouts: [...state.layouts, { id: 'spot', name: 'Spot', desk: v1 }] };
    expect(readLayouts(JSON.stringify(mixed), first).layouts.map((one) => one.id)).toEqual(state.layouts.map((one) => one.id));
    // Nothing usable: the first layouts.
    expect(readLayouts(null, first)).toEqual(first());
    expect(readLayouts('{', first)).toEqual(first());
    expect(readLayouts(JSON.stringify({ layouts: [], active: 'x' }), first)).toEqual(first());
    // An active id naming no layout shows the first.
    expect(readLayouts(JSON.stringify({ ...state, active: 'gone' }), first).active).toBe('trade');
  });

  it("a Trade kept as it shipped before issue 13097, its ticket below the window, opens in Trade's arrangement now; one arranged since stays", () => {
    // Trade as devices kept it before: the order ticket a window high below the last column.
    const BEFORE: Record<string, { x: number; y: number; w: number; h: number }> = {
      account: { x: 0, y: 0, w: 6, h: 10 },
      markets: { x: 0, y: 10, w: 6, h: 14 },
      chart: { x: 6, y: 0, w: 12, h: 24 },
      orders: { x: 18, y: 0, w: 6, h: 11 },
      positions: { x: 18, y: 11, w: 6, h: 13 },
      order: { x: 18, y: 24, w: 6, h: 24 },
    };
    const state = first();
    const old = chooseIn(state.layouts[0]!.desk, 'chart', SOL, BTC).desk;
    const kept = {
      ...old,
      panels: old.panels.map((p) => ({ ...p, grid: BEFORE[p.id]!, settings: p.id === 'chart' ? { interval: '4h' } : p.settings })),
    };
    const stored = { ...state, layouts: [{ ...state.layouts[0]!, desk: kept }, ...state.layouts.slice(1)] };
    const read = readLayouts(JSON.stringify(stored), first) as PerpLayouts;
    const trade = read.layouts[0]!.desk;
    // Each panel where Trade has it now: the recent orders and the positions each half the last column.
    for (const one of trade.panels) expect(one.grid, one.id).toEqual(panel(DESK_PERP_PRESETS.trade, one.id).grid);
    expect(belowOf(trade)?.id).toBe('order');
    // Its settings, links and market kept, and the other layouts as they were.
    expect(panel(trade, 'chart').settings).toEqual({ interval: '4h' });
    expect(trade.links).toEqual(kept.links);
    expect(trade.links?.groups.green?.symbol).toBe('SOL-PERP');
    expect(read.layouts.slice(1)).toEqual(state.layouts.slice(1));
    // A Trade whose border the person moved is theirs: kept as they left it, ticket below.
    const arranged = { ...kept, panels: kept.panels.map((p) => (p.id === 'chart' ? { ...p, grid: { ...p.grid, w: 11 } } : p)) };
    const moved = arranged.panels.map((p) =>
      ['orders', 'positions', 'order'].includes(p.id) ? { ...p, grid: { ...p.grid, x: 17, w: 7 } } : p,
    );
    const theirs = { ...arranged, panels: moved };
    expect(drawable(theirs)).toBe(true);
    const readTheirs = readLayouts(JSON.stringify({ ...state, layouts: [{ ...state.layouts[0]!, desk: theirs }] }), first) as PerpLayouts;
    expect(readTheirs.layouts[0]!.desk).toEqual(theirs);
    // A layout made from another preset that happens to share Trade's old grids is not Trade: untouched.
    expect(withCurrentPreset({ ...kept, preset: 'options' })).toEqual({ ...kept, preset: 'options' });
  });

  it("a Trade kept as issue 13097 shipped it, the ticket over the recent orders, opens in the redesign's S01 now (issue 13830)", () => {
    const SHIPPED: Record<string, { x: number; y: number; w: number; h: number }> = {
      account: { x: 0, y: 0, w: 6, h: 10 },
      markets: { x: 0, y: 10, w: 6, h: 14 },
      chart: { x: 6, y: 0, w: 12, h: 14 },
      positions: { x: 6, y: 14, w: 12, h: 10 },
      order: { x: 18, y: 0, w: 6, h: 18 },
      orders: { x: 18, y: 18, w: 6, h: 6 },
    };
    const state = first();
    const old = chooseIn(state.layouts[0]!.desk, 'chart', SOL, BTC).desk;
    const kept = { ...old, panels: old.panels.map((p) => ({ ...p, grid: SHIPPED[p.id]! })) };
    expect(drawable(kept)).toBe(true);
    const read = readLayouts(JSON.stringify({ ...state, layouts: [{ ...state.layouts[0]!, desk: kept }] }), first) as PerpLayouts;
    const trade = read.layouts[0]!.desk;
    for (const one of trade.panels) expect(one.grid, one.id).toEqual(panel(DESK_PERP_PRESETS.trade, one.id).grid);
    expect(trade.links?.groups.green?.symbol).toBe('SOL-PERP');
    // One the person arranged since stays theirs.
    const theirs = {
      ...kept,
      panels: kept.panels.map((p) =>
        p.id === 'order' ? { ...p, grid: { ...p.grid, h: 17 } } : p.id === 'orders' ? { ...p, grid: { ...p.grid, y: 17, h: 7 } } : p,
      ),
    };
    expect(withCurrentPreset(theirs)).toEqual(theirs);
  });
});

describe('link groups by panel id', () => {
  const two = () => first().layouts[2]!.desk;

  it("a symbol change in the second chart reaches only its group: the ticket's market stays", () => {
    const result = chooseIn(two(), 'chart-2', SOL, BTC);
    expect(result.reached).toEqual(['chart-2']);
    expect(result.order).toBeNull();
    expect(marketOf(result.desk, panel(result.desk, 'chart-2'), BTC)).toEqual(SOL);
    expect(marketOf(result.desk, panel(result.desk, 'chart'), BTC)).toEqual(BTC);
    expect(result.desk.links?.groups.blue).toEqual(SOL);
  });

  it("a symbol change in the order's group reaches every member, and the ticket moves to it", () => {
    const result = chooseIn(two(), 'chart', SOL, BTC);
    expect(result.reached.sort()).toEqual(['chart', 'order', 'positions']);
    expect(result.order).toEqual(SOL);
    expect(marketOf(result.desk, panel(result.desk, 'chart-2'), SOL)).toEqual(ETH);
  });

  it("the order's panels change groups together; joining a group on another market moves the ticket to it", () => {
    const result = joinColour(two(), 'order', 'blue', BTC);
    expect(result.order).toEqual(ETH);
    expect(result.desk.links?.members).toEqual({ chart: 'green', 'chart-2': 'blue', positions: 'blue', order: 'blue' });
    // Joined by a chart instead, the ticket stays.
    const chart = joinColour(two(), 'chart', 'blue', BTC);
    expect(chart.order).toBeNull();
    expect(marketOf(chart.desk, panel(chart.desk, 'chart'), BTC)).toEqual(ETH);
    // The second chart joining the order's group shows the desk's market.
    const joined = joinColour(two(), 'chart-2', 'green', BTC);
    expect(marketOf(joined.desk, panel(joined.desk, 'chart-2'), BTC)).toEqual(BTC);
    expect(joined.desk.links?.groups.blue).toBeUndefined();
  });

  it('a chart unlinked keeps its market and then changes only itself; the order panels never leave their group', () => {
    const alone = unlink(two(), 'chart-2', BTC);
    expect(alone.links?.members['chart-2']).toBeUndefined();
    expect(marketOf(alone, panel(alone, 'chart-2'), BTC)).toEqual(ETH);
    const result = chooseIn(alone, 'chart-2', SOL, BTC);
    expect(result.reached).toEqual(['chart-2']);
    expect(result.order).toBeNull();
    expect(marketOf(result.desk, panel(result.desk, 'chart-2'), BTC)).toEqual(SOL);
    expect(unlink(two(), 'order', BTC)).toEqual(two());
    expect(drawable(result.desk)).toBe(true);
  });
});

describe('panels added, removed and moved', () => {
  const trade = () => startFrom('trade', MARKETS);
  const grids = (desk: ReturnType<typeof trade>) => Object.fromEntries(desk.panels.map((p) => [p.id, p.grid]));

  it("each of Trade's panels, removed and added again, is back where the preset has it, in the order's link group", () => {
    const desk = trade();
    for (const { id, type } of desk.panels) {
      const without = removePanel(desk, id, BTC);
      expect(
        without.panels.some((p) => p.id === id),
        id,
      ).toBe(false);
      expect(drawable(without), id).toBe(true);
      const back = addPanel(without, type as (typeof PERP_PANEL_TYPES)[number], BTC);
      expect(grids(back), id).toEqual(grids(desk));
      expect(back.links, id).toEqual(desk.links);
    }
  });

  it('every type the gallery offers can be added to a start from scratch; the ones a desk has once are refused a second time', () => {
    let desk = startFrom('scratch', MARKETS);
    for (const type of PERP_PANEL_TYPES) {
      desk = addPanel(desk, type, BTC);
      expect(
        desk.panels.some((p) => p.type === type),
        type,
      ).toBe(true);
      expect(drawable(desk), type).toBe(true);
    }
    expect(PERP_PANEL_TYPES.filter((type) => addRefusal(desk, type) === 'there')).toEqual([
      'order-entry',
      'positions',
      'orders',
      'watchlist',
      'scanner',
      'asset',
      'account',
      'pnl',
      'closed-trades',
      'option-chain',
      'option-payoff',
    ]);
    expect(addPanel(desk, 'order-entry', BTC)).toBe(desk);
  });

  it('without the order panel the positions and orders stay: drawn in its place when the desk had none, and never removable', () => {
    const ticket = addPanel(addPanel(startFrom('scratch', MARKETS), 'chart', BTC), 'order-entry', BTC);
    const bare = removePanel(ticket, 'positions', BTC);
    const order = panel(bare, 'order');
    const left = removePanel(bare, 'order', BTC);
    expect(panel(left, 'positions')).toMatchObject({ type: 'positions', grid: order.grid });
    expect(left.links?.members).toEqual({ chart: 'green', positions: 'green' });
    expect(drawable(left)).toBe(true);
    expect(canRemove(left, 'positions')).toBe(false);
    expect(removePanel(left, 'positions', BTC)).toBe(left);
    // A market chosen on the chart still moves the desk, and with it the positions.
    expect(chooseIn(left, 'chart', SOL, BTC).order).toEqual(SOL);
  });

  it('a panel docks against a side of another, or the two trade places', () => {
    const desk = trade();
    const swapped = movePanel(desk, 'markets', 'order', 'swap');
    expect(panel(swapped, 'markets').grid).toEqual(panel(desk, 'order').grid);
    expect(panel(swapped, 'order').grid).toEqual(panel(desk, 'markets').grid);
    const docked = movePanel(desk, 'markets', 'positions', 'bottom');
    expect(shape(treeOf(docked))).toBe('cols@18(cols@6(account,chart),rows@18(rows@12(orders,positions),markets))');
    // The chart's start edge runs past the account and the markets: its neighbour there is the larger, the markets.
    expect(neighbour(desk, 'chart', 'start')?.id).toBe('markets');
    expect(neighbour(desk, 'chart', 'end')?.id).toBe('orders');
    expect(neighbour(desk, 'account', 'end')?.id).toBe('chart');
    expect(neighbour(desk, 'orders', 'bottom')?.id).toBe('positions');
    expect(neighbour(desk, 'orders', 'end')).toBeNull();
  });

  it('any run of adds, removes, moves and resizes keeps a layout the desk can draw and read back', () => {
    // A fixed sequence (a linear congruential generator), so a failure repeats.
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (const from of [...DESK_PERP_PRESET_IDS, 'scratch'] as const) {
      let desk = startFrom(from, MARKETS);
      for (let step = 0; step < 400; step += 1) {
        const any = () => desk.panels[next(desk.panels.length)]!.id;
        const tree = treeOf(desk);
        const did = next(4);
        if (did === 0) desk = addPanel(desk, PERP_PANEL_TYPES[next(PERP_PANEL_TYPES.length)]!, BTC);
        else if (did === 1) desk = removePanel(desk, any(), BTC);
        else if (did === 2) desk = movePanel(desk, any(), any(), (['swap', 'start', 'end', 'top', 'bottom'] as const)[next(5)]!);
        else if (tree?.kind === 'split') desk = moveBorder(desk, tree.path, next(24));
        if (!drawable(desk)) throw new Error(`${from}, step ${step}: ${JSON.stringify(desk)}`);
        for (const p of desk.panels) expect(Math.min(p.grid.w, p.grid.h)).toBeGreaterThanOrEqual(MIN_CELLS);
      }
      const state = { layouts: [{ id: 'mine', name: 'Mine', desk }], active: 'mine' };
      expect(readLayouts(JSON.stringify(state), first)).toEqual(state);
      // Whatever was done, a layout made from a preset resets to the preset's panels, places and sizes.
      if (from === 'scratch') continue;
      const reset = resetLayout(desk, BTC);
      expect(reset.panels.map(({ id, type, grid }) => ({ id, type, grid }))).toEqual(
        DESK_PERP_PRESETS[from].panels.map(({ id, type, grid }) => ({ id, type, grid })),
      );
      expect(drawable(reset)).toBe(true);
      expect(resetStateOf(reset)).toBe('at-preset');
    }
  });
});

describe('a spot desk (#12915)', () => {
  const PURR: DeskLinkContext = { symbol: 'PURR-USDC', venue: 'hyperliquid', kind: 'spot' };
  const SPOT = { desk: PURR, other: PURR };

  it('starts on Trade, one chart, and offers Chart focus alone: no Options, Two charts, Scanner or P&L', () => {
    expect(presetIdsOf('spot')).toEqual(['trade', 'chart-focus']);
    const state = firstLayouts(NAMES, SPOT, DESK_SPOT_PRESET_IDS);
    expect(state.layouts.map((one) => one.id)).toEqual(['trade', 'chart-focus']);
    expect(activeLayout(state).id).toBe('trade');
    for (const one of state.layouts) {
      expect(one.desk.panels.filter((p) => p.type === 'chart')).toHaveLength(1);
      expect(one.desk.panels.every((p) => panelTypesOf('spot').includes(p.type as never))).toBe(true);
      expect(Object.values(one.desk.links?.groups ?? {})).toEqual([PURR]);
    }
  });

  it('the futures desk keeps its six presets and every panel type', () => {
    expect(presetIdsOf('perpetual')).toEqual(DESK_PERP_PRESET_IDS);
    expect(firstLayouts(NAMES, MARKETS).layouts.map((one) => one.id)).toEqual([...DESK_PERP_PRESET_IDS]);
    expect(panelTypesOf('perpetual')).toEqual(PERP_PANEL_TYPES);
  });

  it('draws no panel that reads perpetual figures or draws Long and Short', () => {
    expect(panelTypesOf('spot')).toEqual(['chart', 'order-entry', 'positions', 'orders', 'watchlist', 'asset', 'account', 'social']);
  });

  it('a desk whose one chart is bound to its market refuses a second; without the binding a second chart is added', () => {
    const desk = startFrom('chart-focus', SPOT);
    expect(addRefusal(desk, 'chart', true)).toBe('there');
    expect(addPanel(desk, 'chart', PURR, true)).toBe(desk);
    expect(addRefusal(desk, 'chart')).toBeNull();
    expect(addPanel(desk, 'chart', PURR).panels.filter((p) => p.type === 'chart')).toHaveLength(2);
  });
});

// Issue 13101: a phone stacks the chart first; with a step before trading (verify, or a wallet) the account panel, whose
// main key is that step, follows the chart straight away, and otherwise keeps its place after the positions and orders.
// Issue 12942: a phone shows one part of the layout at a time, chart first, each panel in exactly one part.
describe('the phone parts', () => {
  const parts = (desk: Parameters<typeof phoneTabs>[0], stepFirst = false) =>
    phoneTabs(desk, stepFirst).map(({ tab, panels }) => [tab, panels.map((one) => one.type)]);
  it('Trade: chart, order, positions and orders with the account, markets; it opens on the chart', () => {
    expect(parts(DESK_PERP_PRESETS.trade)).toEqual([
      ['chart', ['chart']],
      ['order', ['order-entry']],
      ['positions', ['positions', 'orders', 'account']],
      ['markets', ['watchlist']],
    ]);
    expect(firstTab(phoneTabs(DESK_PERP_PRESETS.trade))).toBe('chart');
  });
  it('a step before trading puts the account under the chart', () => {
    expect(parts(DESK_PERP_PRESETS.trade, true)[0]).toEqual(['chart', ['chart', 'account']]);
    expect(phoneTabOf(DESK_PERP_PRESETS.trade, 'account', true)).toBe('chart');
  });
  it('every preset shows every panel once, and opens on its scanner, else its chart, else its positions, else its first part', () => {
    for (const desk of Object.values(DESK_PERP_PRESETS)) {
      const shown = phoneTabs(desk).flatMap((one) => one.panels);
      expect(shown.map((one) => one.id).sort()).toEqual(desk.panels.map((one) => one.id).sort());
      const opens = firstTab(phoneTabs(desk));
      const tabs = phoneTabs(desk).map((one) => one.tab);
      const scanner = phoneTabs(desk).find((one) => one.panels.some((panel) => panel.type === 'scanner'))?.tab;
      expect(opens).toBe(scanner ?? (tabs.includes('chart') ? 'chart' : tabs.includes('positions') ? 'positions' : tabs[0]));
    }
  });
  // Issue 14541 (desk walk S03): on a phone the Scanner layout opened on its chart, and no scanner showed.
  it('J-desk-walk S03: the Scanner layout opens on its scanner, the Options layout on its chain', () => {
    const scanner = DESK_PERP_PRESETS.scanner;
    const options = DESK_PERP_PRESETS.options;
    expect(firstTab(phoneTabs(scanner), scanner)).toBe('markets');
    expect(
      phoneTabs(scanner)
        .find((one) => one.tab === 'markets')
        ?.panels.map((one) => one.type),
    ).toContain('scanner');
    expect(firstTab(phoneTabs(options), options)).toBe('options');
    expect(firstTab(phoneTabs(DESK_PERP_PRESETS.trade), DESK_PERP_PRESETS.trade)).toBe('chart');
  });
  it('J-desk-walk S03: a part picked in one layout does not follow into the next', () => {
    const { shownTab } = layouts;
    const scanner = DESK_PERP_PRESETS.scanner;
    const tabs = phoneTabs(scanner);
    expect(shownTab({ layout: 'trade', tab: 'chart' }, 'scanner', tabs, scanner)).toBe('markets');
    expect(shownTab({ layout: 'scanner', tab: 'chart' }, 'scanner', tabs, scanner)).toBe('chart');
    expect(shownTab({ layout: 'scanner', tab: 'book' }, 'scanner', tabs, scanner)).toBe(
      tabs.some((one) => one.tab === 'book') ? 'book' : 'markets',
    );
    expect(shownTab(null, 'scanner', tabs, scanner)).toBe('markets');
  });
  // Issues 14560 and 14561 (the desk walk's S90 and S91): at 760 and 520 px the Scanner layout opened on its chart, so
  // the narrow desk showed the phone's parts and no scanner; a layout made around its scanner opens on the scanner.
  it('J-desk-walk S90 S91: the Scanner layout opens on the part that holds its scanner', () => {
    const tabs = phoneTabs(DESK_PERP_PRESETS.scanner);
    expect(tabs.find((one) => one.tab === firstTab(tabs))?.panels.map((one) => one.type)).toContain('scanner');
  });
});

describe('the phone stack', () => {
  const ids = (stepFirst: boolean) => stackOf(DESK_PERP_PRESETS.trade, stepFirst).map((one) => one.type);
  it('a trader: the chart, the positions and orders, the ticket, then the account and the markets', () => {
    expect(ids(false)).toEqual(['chart', 'positions', 'orders', 'order-entry', 'account', 'watchlist']);
  });
  it('a step before trading: the chart, then the account, then the rest in their order', () => {
    expect(ids(true)).toEqual(['chart', 'account', 'positions', 'orders', 'order-entry', 'watchlist']);
  });
  it('a layout with no chart keeps its order', () => {
    const pnl = DESK_PERP_PRESETS.pnl;
    expect(stackOf(pnl, true)).toEqual(stackOf(pnl, false));
  });
});
