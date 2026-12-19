import { describe, expect, it } from 'vitest';
import {
  DESK_GRID_COLUMNS,
  DESK_PERP_PRESETS,
  DESK_SPOT_PRESETS,
  type DeskLinkContext,
} from '@intafaced/contracts/desk-layouts-preferences';
import {
  activeLayout,
  addPanel,
  firstTab,
  phoneTabs,
  addRefusal,
  belowOf,
  chooseIn,
  DESK_PERP_PRESET_IDS,
  DESK_SPOT_PRESET_IDS,
  drawable,
  firstLayouts,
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
  resetBorder,
  resetLayout,
  resetStateOf,
  sharesOf,
  stackOf,
  startFrom,
  treeOf,
  type PerpLayouts,
  type Tree,
} from './layouts';
import * as layouts from './layouts';

const ctx = (symbol: string): DeskLinkContext => ({ symbol, venue: 'hyperliquid', kind: 'perpetual' });
const BTC = ctx('BTC-PERP');
const ETH = ctx('ETH-PERP');
const SOL = ctx('SOL-PERP');
const MARKETS = { desk: BTC, other: ETH };
const PURR: DeskLinkContext = { symbol: 'PURR-USDC', venue: 'hyperliquid', kind: 'spot' };
const SPOT = { desk: PURR, other: PURR };
const NAMES = {
  trade: 'Trade',
  'chart-focus': 'Chart focus',
  'two-charts': 'Two charts',
  scanner: 'Scanner',
  pnl: 'P&L',
  options: 'Options',
};
const first = () => firstLayouts(NAMES, MARKETS);

function shape(tree: Tree | null): string {
  if (!tree) return 'none';
  if (tree.kind === 'panel') return tree.panel.id;
  return `${tree.axis}@${tree.at}(${shape(tree.a)},${shape(tree.b)})`;
}

const panel = (desk: (typeof DESK_PERP_PRESETS)['trade'], id: string) => desk.panels.find((one) => one.id === id)!;

describe("the perp desk's presets as docked columns", () => {
  it('each preset is a tree of borders that run the whole length of what they divide', () => {
    expect(shape(treeOf(DESK_PERP_PRESETS.trade))).toBe(
      'rows@17(cols@20(cols@16(cols@12(chart,depth),order),tape),cols@13(positions,orders))',
    );
    expect(shape(treeOf(DESK_SPOT_PRESETS.trade))).toBe('cols@18(cols@6(rows@10(account,markets),chart),rows@12(orders,positions))');
    expect(belowOf(DESK_SPOT_PRESETS.trade)?.id).toBe('order');
    for (const id of ['scanner', 'options'] as const) expect(belowOf(DESK_PERP_PRESETS[id])?.id).toBe('order');
    for (const id of ['trade', 'chart-focus', 'two-charts', 'pnl'] as const) expect(belowOf(DESK_PERP_PRESETS[id])).toBeNull();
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
    if (tree.a.a.kind !== 'split' || tree.a.a.a.kind !== 'split') throw new Error('shape');
    expect(sharesOf(tree)).toEqual([17, 7]);
    expect(sharesOf(tree.a)).toEqual([20, 4]);
    expect(sharesOf(tree.a.a)).toEqual([16, 4]);
    expect(sharesOf(tree.a.a.a)).toEqual([12, 4]);
    expect(sharesOf(tree.b)).toEqual([13, 11]);
    expect(panel(DESK_PERP_PRESETS.trade, 'chart').grid).toEqual({ x: 0, y: 0, w: 12, h: 17 });
    expect(panel(DESK_PERP_PRESETS.trade, 'orders').grid).toEqual({ x: 13, y: 17, w: 11, h: 7 });
    expect(panel(DESK_PERP_PRESETS.trade, 'positions').grid).toEqual({ x: 0, y: 17, w: 13, h: 7 });
    expect(panel(DESK_PERP_PRESETS.trade, 'order').grid).toEqual({ x: 16, y: 0, w: 4, h: 17 });
    expect(sharesOf(tree.b)[0] + sharesOf(tree.b)[1]).toBe(DESK_GRID_COLUMNS);
  });
});

describe('borders', () => {
  const trade = startFrom('trade', SPOT);

  it('move in whole grid steps: the panels ending on the border grow, the ones starting on it move with it, nothing else', () => {
    const moved = moveBorder(trade, '', 17);
    expect(panel(moved, 'orders').grid).toEqual({ x: 17, y: 0, w: 7, h: 12 });
    expect(panel(moved, 'positions').grid).toEqual({ x: 17, y: 12, w: 7, h: 12 });
    expect(panel(moved, 'chart').grid).toEqual({ x: 6, y: 0, w: 11, h: 24 });
    for (const id of ['account', 'markets']) expect(panel(moved, id).grid).toEqual(panel(trade, id).grid);
    expect(panel(moveBorder(trade, '', 16.6), 'orders').grid.x).toBe(17);
    expect(panel(moveBorder(trade, 'b', 8), 'positions').grid).toEqual({ x: 18, y: 8, w: 6, h: 16 });
    expect(panel(moveBorder(trade, 'aa', 12), 'markets').grid).toEqual({ x: 0, y: 12, w: 6, h: 12 });
  });

  it('never leave a panel under its least size, and a border that goes nowhere changes nothing', () => {
    expect(panel(moveBorder(trade, '', 30), 'orders').grid.w).toBe(MIN_CELLS);
    expect(panel(moveBorder(trade, '', 0), 'chart').grid.w).toBe(MIN_CELLS);
    expect(panel(moveBorder(trade, 'a', -5), 'markets').grid.w).toBe(MIN_CELLS);
    expect(moveBorder(trade, '', 18)).toBe(trade);
    expect(moveBorder(trade, 'zz', 3)).toBe(trade);
    expect(moveBorder(trade, '', Number.NaN)).toBe(trade);
    expect(moveBorder(trade, '', Number.POSITIVE_INFINITY)).toBe(trade);
    for (const to of [-10, 0, 7, 12, 30]) expect(drawable(moveBorder(trade, '', to))).toBe(true);
  });

  it("keep a panel's least width in this window's grid columns, and never squeeze one already under it (#14563)", () => {
    const at1440 = leastCellsAt(60, (property) => (property === '--pd-least-chart' ? 448 : 0));
    expect(at1440(panel(trade, 'chart'))).toBe(8);
    expect(at1440(panel(trade, 'orders'))).toBe(MIN_CELLS);
    expect(panel(moveBorder(trade, '', 0, at1440), 'chart').grid.w).toBe(8);
    expect(leastCellsAt(0, () => 448)(panel(trade, 'chart'))).toBe(MIN_CELLS);
    expect(leastCellsAt(60, () => 0)(panel(trade, 'chart'))).toBe(MIN_CELLS);
    const narrow = moveBorder(trade, '', 10);
    expect(panel(moveBorder(narrow, '', 9, at1440), 'chart').grid.w).toBe(4);
    expect(panel(moveBorder(narrow, '', 11, at1440), 'chart').grid.w).toBe(5);
  });

  it('one is put back where the preset has it, or all of them', () => {
    const moved = moveBorder(moveBorder(trade, '', 15), 'a', 7);
    expect(panel(resetBorder(moved, ''), 'orders').grid.x).toBe(18);
    expect(panel(resetBorder(moved, ''), 'markets').grid.w).toBe(7);
    expect(resetLayout(moved, PURR).panels).toEqual(trade.panels);
  });

  it('Reset layout puts a preset back after a panel was added, one removed, one moved and a border dragged (#13358)', () => {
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
  it("a Trade kept as it shipped before issue 13097, its ticket below the window, opens in Trade's arrangement now; one arranged since stays", () => {
    const BEFORE: Record<string, { x: number; y: number; w: number; h: number }> = {
      account: { x: 0, y: 0, w: 6, h: 10 },
      markets: { x: 0, y: 10, w: 6, h: 14 },
      chart: { x: 6, y: 0, w: 12, h: 24 },
      orders: { x: 18, y: 0, w: 6, h: 11 },
      positions: { x: 18, y: 11, w: 6, h: 13 },
      order: { x: 18, y: 24, w: 6, h: 24 },
    };
    const state = first();
    const old = chooseIn(DESK_SPOT_PRESETS.trade, 'chart', SOL, BTC).desk;
    const kept = {
      ...old,
      panels: old.panels.map((p) => ({ ...p, grid: BEFORE[p.id]!, settings: p.id === 'chart' ? { interval: '4h' } : p.settings })),
    };
    const stored = { ...state, layouts: [{ ...state.layouts[0]!, desk: kept }, ...state.layouts.slice(1)] };
    const read = readLayouts(JSON.stringify(stored), first) as PerpLayouts;
    const trade = read.layouts[0]!.desk;
    for (const one of trade.panels) expect(one.grid, one.id).toEqual(panel(DESK_PERP_PRESETS.trade, one.id).grid);
    expect(trade.panels.map((one) => one.id).sort()).toEqual(DESK_PERP_PRESETS.trade.panels.map((one) => one.id).sort());
    expect(belowOf(trade)).toBeNull();
    expect(panel(trade, 'chart').settings).toEqual({ interval: '4h' });
    expect(trade.links?.groups).toEqual(kept.links?.groups);
    expect(trade.links?.members).toEqual({ ...kept.links?.members, depth: 'green', tape: 'green' });
    expect(trade.links?.groups.green?.symbol).toBe('SOL-PERP');
    expect(read.layouts.slice(1)).toEqual(state.layouts.slice(1));
    const arranged = { ...kept, panels: kept.panels.map((p) => (p.id === 'chart' ? { ...p, grid: { ...p.grid, w: 11 } } : p)) };
    const moved = arranged.panels.map((p) =>
      ['orders', 'positions', 'order'].includes(p.id) ? { ...p, grid: { ...p.grid, x: 17, w: 7 } } : p,
    );
    const theirs = { ...arranged, panels: moved };
    expect(drawable(theirs)).toBe(true);
    const readTheirs = readLayouts(JSON.stringify({ ...state, layouts: [{ ...state.layouts[0]!, desk: theirs }] }), first) as PerpLayouts;
    expect(readTheirs.layouts[0]!.desk).toEqual(theirs);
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
    const old = chooseIn(DESK_SPOT_PRESETS.trade, 'chart', SOL, BTC).desk;
    const kept = { ...old, panels: old.panels.map((p) => ({ ...p, grid: SHIPPED[p.id]! })) };
    expect(drawable(kept)).toBe(true);
    const read = readLayouts(JSON.stringify({ ...state, layouts: [{ ...state.layouts[0]!, desk: kept }] }), first) as PerpLayouts;
    const trade = read.layouts[0]!.desk;
    for (const one of trade.panels) expect(one.grid, one.id).toEqual(panel(DESK_PERP_PRESETS.trade, one.id).grid);
    expect(trade.links?.groups.green?.symbol).toBe('SOL-PERP');
    const theirs = {
      ...kept,
      panels: kept.panels.map((p) =>
        p.id === 'order' ? { ...p, grid: { ...p.grid, h: 17 } } : p.id === 'orders' ? { ...p, grid: { ...p.grid, y: 17, h: 7 } } : p,
      ),
    };
    expect(withCurrentPreset(theirs)).toEqual(theirs);
  });
});

describe('panels added, removed and moved', () => {
  it('a panel docks against a side of another, or the two trade places', () => {
    const desk = startFrom('trade', SPOT);
    const swapped = movePanel(desk, 'markets', 'order', 'swap');
    expect(panel(swapped, 'markets').grid).toEqual(panel(desk, 'order').grid);
    expect(panel(swapped, 'order').grid).toEqual(panel(desk, 'markets').grid);
    const docked = movePanel(desk, 'markets', 'positions', 'bottom');
    expect(shape(treeOf(docked))).toBe('cols@18(cols@6(account,chart),rows@18(rows@12(orders,positions),markets))');
    expect(neighbour(desk, 'chart', 'start')?.id).toBe('markets');
    expect(neighbour(desk, 'chart', 'end')?.id).toBe('orders');
    expect(neighbour(desk, 'account', 'end')?.id).toBe('chart');
    expect(neighbour(desk, 'orders', 'bottom')?.id).toBe('positions');
    expect(neighbour(desk, 'orders', 'end')).toBeNull();
  });

  it('any run of adds, removes, moves and resizes keeps a layout the desk can draw and read back', () => {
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

describe('the phone parts', () => {
  it('every preset shows every panel once, and opens on its scanner, else its chart, else its positions, else its first part', () => {
    for (const desk of Object.values(DESK_PERP_PRESETS)) {
      const shown = phoneTabs(desk).flatMap((one) => one.panels);
      const inChart = desk.preset === 'trade' ? ['depth', 'tape'] : [];
      const own = desk.panels.map((one) => one.id).filter((id) => !inChart.includes(id));
      expect(shown.map((one) => one.id).sort()).toEqual(own.sort());
      const opens = firstTab(phoneTabs(desk));
      const tabs = phoneTabs(desk).map((one) => one.tab);
      const scanner = phoneTabs(desk).find((one) => one.panels.some((panel) => panel.type === 'scanner'))?.tab;
      expect(opens).toBe(scanner ?? (tabs.includes('chart') ? 'chart' : tabs.includes('positions') ? 'positions' : tabs[0]));
    }
  });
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
  // Catches: a layout that sets P&L or closed trades above the positions on a wide screen pushing the positions, orders and
  // Cancel all below the phone's first screen (issue 15965); no type or lint knows the order a phone part stacks its panels in.
  it('the Positions part leads with the positions and orders, ahead of the P&L and closed trades in every layout (#15965)', () => {
    for (const desk of Object.values(DESK_PERP_PRESETS)) {
      for (const stepFirst of [false, true]) {
        const part = phoneTabs(desk, stepFirst).find((one) => one.tab === 'positions');
        if (!part) continue;
        const types = part.panels.map((one) => one.type);
        const lead = types.filter((type) => type === 'positions' || type === 'orders');
        expect(types.slice(0, lead.length), `${desk.preset} ${stepFirst}`).toEqual(lead);
      }
    }
    expect(
      phoneTabs(DESK_PERP_PRESETS.pnl)
        .find((one) => one.tab === 'positions')
        ?.panels.map((one) => one.type),
    ).toEqual(['positions', 'pnl', 'closed-trades']);
  });
  it('J-desk-walk S90 S91: the Scanner layout opens on the part that holds its scanner', () => {
    const tabs = phoneTabs(DESK_PERP_PRESETS.scanner);
    expect(tabs.find((one) => one.tab === firstTab(tabs))?.panels.map((one) => one.type)).toContain('scanner');
  });
});

describe('the phone stack', () => {
  const ids = (stepFirst: boolean) => stackOf(DESK_PERP_PRESETS.trade, stepFirst).map((one) => one.type);
  it('a trader: the chart, the positions and orders, the ticket, then the account and the markets', () => {
    expect(ids(false)).toEqual(['chart', 'positions', 'orders', 'order-entry', 'depth', 'tape', 'account', 'watchlist']);
  });
  it('a step before trading: the chart, then the account, then the rest in their order', () => {
    expect(ids(true)).toEqual(['chart', 'account', 'positions', 'orders', 'order-entry', 'depth', 'tape', 'watchlist']);
  });
  it('a layout with no chart keeps its order', () => {
    const pnl = DESK_PERP_PRESETS.pnl;
    expect(stackOf(pnl, true)).toEqual(stackOf(pnl, false));
  });
});
