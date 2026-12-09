// The perp desk's layouts: the presets drawn as docked columns on the 24-column grid with nothing lost,
// borders moved in grid steps, the person's own layouts (create, switch, rename, delete) kept on the device as v2, and
// link groups keyed by panel id: a symbol change reaches only its group, and one that reaches the ticket moves the desk.
import { describe, expect, it } from 'vitest';
import { DESK_GRID_COLUMNS, DESK_PERP_PRESETS, type DeskLinkContext } from '@intafaced/contracts/desk-layouts-preferences';
import {
  addPanel,
  firstTab,
  phoneTabs,
  belowOf,
  chooseIn,
  DESK_PERP_PRESET_IDS,
  drawable,
  firstLayouts,
  marketOf,
  leastCellsAt,
  MIN_CELLS,
  moveBorder,
  movePanel,
  readLayouts,
  withCurrentPreset,
  removePanel,
  resetLayout,
  resetStateOf,
  sharesOf,
  stackOf,
  startFrom,
  treeOf,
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

/** The tree as text: `cols@18(cols@6(rows@10(account,markets),rows@14(chart,positions)),rows@18(order,orders))`. */
function shape(tree: Tree | null): string {
  if (!tree) return 'none';
  if (tree.kind === 'panel') return tree.panel.id;
  return `${tree.axis}@${tree.at}(${shape(tree.a)},${shape(tree.b)})`;
}

const panel = (desk: (typeof DESK_PERP_PRESETS)['trade'], id: string) => desk.panels.find((one) => one.id === id)!;

describe("the perp desk's presets as docked columns", () => {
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
});

describe('borders', () => {
  const trade = DESK_PERP_PRESETS.trade;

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
});

// Issue 13101: a phone stacks the chart first; with a step before trading (verify, or a wallet) the account panel, whose
// main key is that step, follows the chart straight away, and otherwise keeps its place after the positions and orders.
// Issue 12942: a phone shows one part of the layout at a time, chart first, each panel in exactly one part.
describe('the phone parts', () => {
  const parts = (desk: Parameters<typeof phoneTabs>[0], stepFirst = false) =>
    phoneTabs(desk, stepFirst).map(({ tab, panels }) => [tab, panels.map((one) => one.type)]);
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
