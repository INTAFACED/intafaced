// The perp desk's layouts: the presets drawn as docked columns on the 24-column grid with nothing lost,
// borders moved in grid steps, the person's own layouts (create, switch, rename, delete) kept on the device as v2, and
// link groups keyed by panel id: a symbol change reaches only its group, and one that reaches the ticket moves the desk.
import { describe, expect, it } from 'vitest';
import {
  DESK_GRID_COLUMNS,
  DESK_PERP_PRESETS,
  DESK_PERP_ROWS,
  deskLayoutSchema,
  type DeskLinkContext,
  type DeskWorkspaceV1,
} from '@intafaced/contracts/desk-layouts-preferences';
import {
  activeLayout,
  chooseIn,
  createLayout,
  cycle,
  deleteLayout,
  DESK_PERP_PRESET_IDS,
  drawable,
  firstLayouts,
  joinColour,
  jump,
  marketOf,
  MIN_CELLS,
  moveBorder,
  readLayouts,
  renameLayout,
  resetBorder,
  resetBorders,
  sharesOf,
  switchTo,
  treeOf,
  unlink,
  type PerpLayouts,
  type Tree,
} from './layouts';

const ctx = (symbol: string): DeskLinkContext => ({ symbol, venue: 'hyperliquid', kind: 'perpetual' });
const BTC = ctx('BTC-PERP');
const ETH = ctx('ETH-PERP');
const SOL = ctx('SOL-PERP');
const MARKETS = { desk: BTC, other: ETH };
const NAMES = { trade: 'Trade', 'chart-focus': 'Chart focus', 'two-charts': 'Two charts', options: 'Options' };
const first = () => firstLayouts(NAMES, MARKETS);
const ok = <T>(value: T | string): T => {
  if (typeof value === 'string') throw new Error(`refused: ${value}`);
  return value;
};

/** The tree as text: `cols@19(cols@7(markets,rows@16(chart,positions)),order)`. */
function shape(tree: Tree | null): string {
  if (!tree) return 'none';
  if (tree.kind === 'panel') return tree.panel.id;
  return `${tree.axis}@${tree.at}(${shape(tree.a)},${shape(tree.b)})`;
}

const panel = (desk: (typeof DESK_PERP_PRESETS)['trade'], id: string) => desk.panels.find((one) => one.id === id)!;

describe("the perp desk's presets as docked columns", () => {
  it('each preset is a tree of borders that run the whole length of what they divide', () => {
    expect(shape(treeOf(DESK_PERP_PRESETS.trade))).toBe('cols@19(cols@7(markets,rows@16(chart,positions)),order)');
    expect(shape(treeOf(DESK_PERP_PRESETS['chart-focus']))).toBe('cols@19(rows@19(chart,positions),order)');
    expect(shape(treeOf(DESK_PERP_PRESETS['two-charts']))).toBe('cols@19(rows@18(cols@10(chart,chart-2),positions),order)');
    expect(shape(treeOf(DESK_PERP_PRESETS.options))).toBe('cols@19(rows@14(cols@12(chart,payoff),chain),order)');
    for (const id of DESK_PERP_PRESET_IDS) expect(drawable(DESK_PERP_PRESETS[id]), id).toBe(true);
  });

  it("maps the desk's docked columns onto the 24-column grid without loss: each split's shares are whole grid cells that sum to its part", () => {
    const tree = treeOf(DESK_PERP_PRESETS.trade)!;
    if (tree.kind !== 'split' || tree.a.kind !== 'split' || tree.a.b.kind !== 'split') throw new Error('shape');
    // The ticket's column beside the rest, the markets beside the centre, the chart over the positions.
    expect(sharesOf(tree)).toEqual([19, 5]);
    expect(sharesOf(tree.a)).toEqual([7, 12]);
    expect(sharesOf(tree.a.b)).toEqual([16, 8]);
    // Drawn and stored are the same numbers: each panel's grid is exactly the cells its split shares give it.
    expect(panel(DESK_PERP_PRESETS.trade, 'order').grid).toEqual({ x: 19, y: 0, w: 5, h: DESK_PERP_ROWS });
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
    // A panel type this desk does not draw, or no ticket, is not drawable either.
    expect(
      drawable({
        ...DESK_PERP_PRESETS.trade,
        panels: DESK_PERP_PRESETS.trade.panels.map((p) => (p.id === 'markets' ? { ...p, type: 'news' } : p)),
      }),
    ).toBe(false);
    expect(
      drawable({
        ...DESK_PERP_PRESETS.trade,
        panels: DESK_PERP_PRESETS.trade.panels.map((p) => (p.id === 'order' ? { ...p, type: 'chart' } : p)),
      }),
    ).toBe(false);
  });
});

describe('borders', () => {
  const trade = DESK_PERP_PRESETS.trade;

  it('move in whole grid steps: the panels ending on the border grow, the ones starting on it move with it, nothing else', () => {
    const moved = moveBorder(trade, '', 18);
    expect(panel(moved, 'order').grid).toEqual({ x: 18, y: 0, w: 6, h: 24 });
    expect(panel(moved, 'chart').grid).toEqual({ x: 7, y: 0, w: 11, h: 16 });
    expect(panel(moved, 'positions').grid).toEqual({ x: 7, y: 16, w: 11, h: 8 });
    expect(panel(moved, 'markets').grid).toEqual(panel(trade, 'markets').grid);
    // A drag lands on the nearest grid line.
    expect(panel(moveBorder(trade, '', 17.6), 'order').grid.x).toBe(18);
    // The rows border, inside the centre.
    expect(panel(moveBorder(trade, 'ab', 12), 'positions').grid).toEqual({ x: 7, y: 12, w: 12, h: 12 });
  });

  it('never leave a panel under its least size, and a border that goes nowhere changes nothing', () => {
    expect(panel(moveBorder(trade, '', 30), 'order').grid.w).toBe(MIN_CELLS);
    // The ticket's border to the start stops where the chart keeps its least size.
    expect(panel(moveBorder(trade, '', 0), 'chart').grid.w).toBe(MIN_CELLS);
    expect(panel(moveBorder(trade, 'a', -5), 'markets').grid.w).toBe(MIN_CELLS);
    expect(moveBorder(trade, '', 19)).toBe(trade);
    expect(moveBorder(trade, 'zz', 3)).toBe(trade);
    expect(moveBorder(trade, '', Number.NaN)).toBe(trade);
    expect(moveBorder(trade, '', Number.POSITIVE_INFINITY)).toBe(trade);
    for (const to of [-10, 0, 7, 12, 30]) expect(drawable(moveBorder(trade, '', to))).toBe(true);
  });

  it('one is put back where the preset has it, or all of them', () => {
    const moved = moveBorder(moveBorder(trade, '', 15), 'a', 7);
    expect(panel(resetBorder(moved, ''), 'order').grid.x).toBe(19);
    expect(panel(resetBorder(moved, ''), 'markets').grid.w).toBe(7);
    expect(resetBorders(moved).panels).toEqual(trade.panels);
  });
});

describe("the person's own layouts", () => {
  it("a device starts with the presets, Trade shown, each on the desk market (Two charts' second chart on another)", () => {
    const state = first();
    expect(state.layouts.map((one) => [one.id, one.name])).toEqual([
      ['trade', 'Trade'],
      ['chart-focus', 'Chart focus'],
      ['two-charts', 'Two charts'],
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
    expect(activeLayout(state)).toMatchObject({ id: 'layout-5', name: 'Two charts 2' });
    expect(activeLayout(state).desk.preset).toBe('two-charts');
    state = ok(createLayout(state, 'scratch', 'New layout', MARKETS));
    expect(activeLayout(state).name).toBe('New layout');
    expect(shape(treeOf(activeLayout(state).desk))).toBe('cols@19(chart,order)');
    state = switchTo(state, 'chart-focus');
    expect(state.active).toBe('chart-focus');
    expect(cycle(state, 1).active).toBe('two-charts');
    expect(cycle(cycle(state, -1), -1).active).toBe('layout-6');
    expect(jump(state, 5).active).toBe('layout-5');
    expect(jump(state, 8)).toBe(state);
    // Rename: trimmed; blank, too long or another's name (any case) is refused and nothing changes.
    expect(renameLayout(state, 'layout-5', '  Scalp ')).toMatchObject({
      layouts: expect.arrayContaining([expect.objectContaining({ id: 'layout-5', name: 'Scalp' })]),
    });
    expect(renameLayout(state, 'layout-5', '   ')).toBe('blank');
    expect(renameLayout(state, 'layout-5', 'x'.repeat(41))).toBe('too-long');
    expect(renameLayout(state, 'layout-5', 'trade')).toBe('taken');
    expect(ok(renameLayout(state, 'trade', 'TRADE')).layouts[0]!.name).toBe('TRADE');
    // Delete: the next one is shown; the last layout stays.
    const shownDeleted = ok(deleteLayout(switchTo(state, 'chart-focus'), 'chart-focus'));
    expect(shownDeleted.active).toBe('two-charts');
    expect(ok(deleteLayout(switchTo(state, 'layout-6'), 'layout-6')).active).toBe('layout-5');
    let one: PerpLayouts | string = state;
    for (const id of ['trade', 'chart-focus', 'two-charts', 'options', 'layout-5']) one = ok(deleteLayout(one as PerpLayouts, id));
    expect(deleteLayout(one as PerpLayouts, 'layout-6')).toBe('last');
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
