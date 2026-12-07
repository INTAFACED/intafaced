// The perp desk's layouts: the presets drawn as docked columns on the 24-column grid with nothing lost,
// borders moved in grid steps, the person's own layouts (create, switch, rename, delete) kept on the device as v2, and
// link groups keyed by panel id: a symbol change reaches only its group, and one that reaches the ticket moves the desk.
import { describe, expect, it } from 'vitest';
import {
  DESK_PERP_PRESETS,
  deskLayoutSchema,
  type DeskLinkContext,
  type DeskWorkspaceV1,
} from '@intafaced/contracts/desk-layouts-preferences';
import {
  activeLayout,
  addPanel,
  belowOf,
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
  movePanel,
  PERP_PANEL_TYPES,
  panelTypesOf,
  readLayouts,
  withCurrentPreset,
  removePanel,
  renameLayout,
  resetLayout,
  resetStateOf,
  startFrom,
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

describe('borders', () => {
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
});

describe("the person's own layouts", () => {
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
  it('draws no panel that reads perpetual figures or draws Long and Short', () => {
    expect(panelTypesOf('spot')).toEqual(['chart', 'order-entry', 'positions', 'orders', 'watchlist', 'account', 'social']);
  });
});

// Issue 13101: a phone stacks the chart first; with a step before trading (verify, or a wallet) the account panel, whose
// main key is that step, follows the chart straight away, and otherwise keeps its place after the positions and orders.
// Issue 12942: a phone shows one part of the layout at a time, chart first, each panel in exactly one part.
