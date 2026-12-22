import {
  DESK_GRID_STEP,
  DESK_PANELS_HARD_MAX,
  type DeskLinkColour,
  type DeskLinkContext,
  type DeskPanel,
  type DeskWorkspaceV2 as Desk,
} from '@intafaced/contracts/desk-layouts-preferences';
import { joinGroup } from '../desk/link-groups';
import { freePanelId, marketOf, orderColour, type PerpPanelType } from '../perps/layouts';
import { measureRoom, placeByPanel, placeSomewhere, startingGrid, type Room } from '../perps/layouts-room';
import { everyMarketScan } from '../perps/scan-table';

export const PLAN_CHARTS_MAX = 16;
export const ULTRAWIDE_PX = 3840;
export type FirstMarkets = { own: readonly string[]; held: readonly string[] };
export type Plan = 'trade' | 'focus' | 'timeframes' | number;
type Options = {
  market: DeskLinkContext;
  others: readonly string[];
  first?: FirstMarkets;
  width: number;
  plan: Plan;
  chart?: DeskPanel['settings'];
  publicDesk?: boolean;
  watch?: boolean;
  book?: boolean;
};
const AGAIN_AT = ['4h', '1d', '15m', '5m'] as const;
const SIDE_CHARTS = 6;
const HELD_AGAIN_AT = ['4h', '1d', '15m'] as const;
const SIDE_ROWS = [[1], [1], [1, 1], [1, 1, 1], [2, 2], [1, 2, 2], [2, 2, 2]] as const;

function sideBoxes(count: number): DeskPanel['grid'][] {
  const rows = SIDE_ROWS[Math.min(count, SIDE_ROWS.length - 1)]!;
  const h = 18 / rows.length;
  return rows.flatMap((across, row) =>
    Array.from({ length: across }, (_, i) => ({ x: (6 / across) * i, y: 6 + h * row, w: 6 / across, h })),
  );
}

function sideCharts(desk: string, others: readonly string[], { own, held }: FirstMarkets) {
  const traded = new Set(others);
  const markets = [...new Set([...own.filter((symbol) => traded.has(symbol)), ...others])];
  const kept = [...new Set(held)].filter((symbol) => symbol === desk || traded.has(symbol));
  const again = HELD_AGAIN_AT.flatMap((interval) => kept.map((symbol) => ({ symbol, interval })));
  return [...markets.map((symbol) => ({ symbol, interval: '1h' })), ...again].slice(0, SIDE_CHARTS);
}

export function summitDesk({
  market,
  others,
  first = { own: [], held: [] },
  width,
  plan,
  publicDesk = false,
  chart = {},
  watch = true,
  book = true,
}: Options): Desk {
  const desk: Desk = { v: 2, columns: 24, panels: [], links: { groups: { green: market }, members: {} } };
  const add = (
    type: PerpPanelType,
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    settings: DeskPanel['settings'] = {},
    pin?: string,
  ) => {
    desk.panels.push({ type, id, grid: { x, y, w, h }, settings: pin ? { ...settings, symbol: pin } : settings });
    if (!pin) desk.links!.members[id] = 'green';
  };
  const wings = (plan === 'trade' || plan === 'focus') && width >= 3000;
  const left = wings ? 6 : 0,
    end = wings ? 21 : 24;
  const ticket = width < 1260 ? 7 : width < 1700 ? 5 : width < 2350 ? 4 : width < 4000 ? 3 : 2;
  const right = end - ticket;
  const rail = watch && width >= 1240 ? (width < 1650 ? 4 : 3) : 0;
  const bottom = 18;
  add('order-entry', 'order', right, 0, ticket, 24, { summitCustom: true, summitGrid: true, summitPlan: plan });
  if (rail) {
    const account = width >= 3000 ? 8 : width >= 1900 ? 10 : 12;
    add('account', 'equity', left, 0, rail, account);
    add('watchlist', 'markets', left, account, rail, bottom - account);
  }
  const orders = width >= 1900 ? Math.min(7, Math.floor((right - left) / 3)) : 0;
  const dock = watch && !rail ? 5 : 0;
  if (dock) add('account', 'equity', left, bottom, dock, 6);
  const list = publicDesk && dock ? 5 : 0;
  if (list) add('watchlist', 'markets', left + dock, bottom, list, 6);
  add('positions', 'positions', left + dock + list, bottom, right - left - orders - dock - list, 6);
  if (orders) add('orders', 'orders', right - orders, bottom, orders, 6);
  const depth = plan === 'trade' && book ? (width < 1240 ? 6 : width < 1650 ? 4 : 3) : 0;
  const tape = depth && width >= 1900 ? 3 : 0;
  if (depth) add('depth', 'depth', right - depth - (wings ? 0 : tape), 0, depth, wings ? 12 : bottom);
  if (tape) add('tape', 'tape', right - tape, wings ? 12 : 0, tape, wings ? 6 : bottom);
  const x = left + rail;
  const widthForCharts = right - (wings ? 0 : tape) - depth - x;
  const count = plan === 'timeframes' ? 4 : plan === 'focus' ? 2 : plan === 'trade' ? 1 : plan;
  if (!Number.isInteger(count) || count < 1 || count > PLAN_CHARTS_MAX) throw new RangeError('Choose one to sixteen charts.');
  const rows = count <= 2 ? 1 : count <= 8 ? 2 : width >= 3000 ? (count <= 12 ? 2 : 3) : count <= 12 ? 3 : 4;
  const even = (cells: number) => (count <= 8 ? Math.round(cells) : Math.round(cells / DESK_GRID_STEP) * DESK_GRID_STEP);
  const inRow = (row: number) => Math.floor(count / rows) + (row < count % rows ? 1 : 0);
  const before = (row: number) => Array.from({ length: row }, (_, i) => inRow(i)).reduce((sum, n) => sum + n, 0);
  const other = (index: number) => others[index % others.length] ?? market.symbol;
  const base = String(chart.interval || '1h');
  const again = AGAIN_AT.filter((one) => one !== base);
  const intervalOf = (index: number) => {
    const round = others.length === 0 ? index + 1 : Math.floor(index / others.length);
    return round === 0 ? base : again[(round - 1) % again.length]!;
  };
  for (let i = 0; i < count; i++) {
    const row = Array.from({ length: rows }, (_, n) => n).findLast((n) => i >= before(n)) ?? 0;
    const cols = inRow(row);
    const col = i - before(row);
    const start = even((widthForCharts * col) / cols);
    const finish = even((widthForCharts * (col + 1)) / cols);
    const linked = !i || plan === 'timeframes' || plan === 'focus';
    const interval =
      plan === 'timeframes'
        ? ['5m', '15m', '1h', '4h'][i]!
        : plan === 'focus' && i
          ? ['4h', '1d'].includes(String(chart.interval))
            ? '15m'
            : '4h'
          : i
            ? intervalOf(i - 1)
            : base;
    add(
      'chart',
      i ? 'chart-' + (i + 1) : 'chart',
      x + start,
      (bottom / rows) * row,
      finish - start,
      bottom / rows,
      {
        ...(plan === 'trade' && !chart.interval ? {} : { interval }),
        ma20: !!chart.ma20,
        ema9: !!chart.ema9,
        summitZoom: Number(chart.summitZoom || 5.6),
      },
      linked ? undefined : other(i - 1),
    );
  }
  if (wings) {
    add('scanner', 'scanner', 0, 0, 3, 6);
    add('scanner', 'losers', 3, 0, 3, 6, { summitView: 'losers' });
    const side = sideCharts(market.symbol, others, first);
    sideBoxes(side.length).forEach(({ x, y, w, h }, i) =>
      add('chart', 'chart-' + (i + count + 1), x, y, w, h, { interval: side[i]?.interval ?? '1d' }, side[i]?.symbol),
    );
    const short = width >= ULTRAWIDE_PX ? 3 : 6;
    const tall = 12 - short;
    add('account', 'exposure', 21, 0, 3, short, { summitView: 'exposure' });
    add('positions', 'protection', 21, short, 3, short, { summitView: 'protection' });
    add('pnl', 'pnl', 21, 2 * short, 3, tall);
    add('closed-trades', 'history', 21, 2 * short + tall, 3, tall);
  }
  return desk;
}

export function summitPlanOf(desk: Desk): Plan | undefined {
  const meta = desk.panels.find((p) => (p.type === 'order-entry' || p.type === 'positions') && p.settings.summitGrid === true);
  if (!meta) return;
  const plan = meta.settings.summitPlan;
  if (typeof plan === 'number' && Number.isInteger(plan) && plan >= 1 && plan <= PLAN_CHARTS_MAX) return plan;
  return plan === 'focus' || plan === 'timeframes' ? plan : 'trade';
}

export function whole(desk: Desk) {
  return summitPlanOf(desk) !== undefined;
}

const INDEPENDENT: readonly string[] = ['chart', 'depth', 'tape'];
const MANY: readonly string[] = [...INDEPENDENT, 'watchlist', 'scanner'];

export type WidgetView = 'exposure' | 'protection';
export type Widget = { type: PerpPanelType; view?: WidgetView | undefined };
export type NewPanel = { panel: DeskPanel; colour: DeskLinkColour | undefined; home: boolean };
export type AddFrom = { copy?: DeskPanel | undefined; template?: Desk | undefined; layout?: string | undefined; room?: Room | undefined };

const viewOf = (panel: DeskPanel) => (panel.settings.summitView === 'losers' ? undefined : panel.settings.summitView);
const isWidget = (panel: DeskPanel, { type, view }: Widget) => panel.type === type && viewOf(panel) === view;

export const onDesk = (desk: Desk, widget: Widget) => desk.panels.find((panel) => isWidget(panel, widget));
export const onlyOnce = ({ type }: Widget) => !MANY.includes(type);

const removedFrom = new Map<string, { panel: DeskPanel; linked: boolean }[]>();
const REMEMBERED_MAX = 24;

export function rememberRemoved(layout: string, desk: Desk, panel: DeskPanel) {
  const linked = desk.links?.members[panel.id] !== undefined;
  removedFrom.set(layout, [{ panel, linked }, ...(removedFrom.get(layout) ?? [])].slice(0, REMEMBERED_MAX));
}

export function newPanel(
  desk: Desk,
  widget: Widget,
  market: DeskLinkContext,
  symbols: readonly string[],
  { copy, template, layout, room = measureRoom(null) }: AddFrom = {},
): NewPanel | null {
  const { type, view } = widget;
  const there = onDesk(desk, widget);
  if ((there && onlyOnce(widget)) || desk.panels.length >= DESK_PANELS_HARD_MAX) return null;
  const returns = !there || !INDEPENDENT.includes(type);
  const gone = (one: DeskPanel) => isWidget(one, widget) && !desk.panels.some((p) => p.id === one.id);
  const removed = returns && !copy ? removedFrom.get(layout ?? '')?.find((one) => gone(one.panel)) : undefined;
  const shipped = there ? undefined : template && onDesk(template, widget);
  const was = removed?.panel ?? shipped;
  const id = was && !desk.panels.some((p) => p.id === was.id) ? was.id : freePanelId(desk, view ?? type);
  const grid = was?.grid ?? startingGrid(type, room);
  const linked = removed?.linked ?? (!INDEPENDENT.includes(type) || shipped !== undefined || (!there && type !== 'chart'));
  const home = was !== undefined;
  if (linked && !copy) {
    const settings = {
      ...(type === 'scanner' && !was ? { scan: everyMarketScan() } : {}),
      ...(view ? { summitView: view } : {}),
      ...was?.settings,
    };
    return { panel: { id, type, settings, grid }, colour: orderColour(desk), home };
  }
  const used = new Set(desk.panels.filter((p) => p.type === 'chart').map((p) => marketOf(desk, p, market).symbol));
  const fresh = type === 'chart' ? (symbols.find((s) => !used.has(s)) ?? market.symbol) : market.symbol;
  const symbol = copy ? marketOf(desk, copy, market).symbol : (was?.settings.symbol ?? fresh);
  const settings = { ...(copy ?? was)?.settings, symbol, sync: { interval: false } };
  return { panel: { id, type, settings, grid }, colour: undefined, home };
}

export function joinNew(desk: Desk, { panel, colour }: NewPanel, market: DeskLinkContext): Desk {
  if (colour === undefined) return desk;
  const links = desk.links ?? { members: {}, groups: {} };
  return { ...desk, links: joinGroup({ ...links, groups: { ...links.groups, [colour]: { ...market } } }, panel.id, colour, market) };
}

export function addWidget(desk: Desk, widget: Widget, market: DeskLinkContext, symbols: readonly string[], from: AddFrom = {}): Desk {
  const added = newPanel(desk, widget, market, symbols, from);
  if (!added) return desk;
  const room = from.room ?? measureRoom(null);
  const beside = from.copy ? placeByPanel(desk, added.panel, from.copy, room) : null;
  const placed = beside ?? placeSomewhere(desk, added.panel, room, added.home);
  return placed ? joinNew(placed, added, market) : desk;
}

export const addIndependent = (
  desk: Desk,
  type: PerpPanelType,
  market: DeskLinkContext,
  symbols: readonly string[],
  copy?: DeskPanel,
  room?: Room,
) => addWidget(desk, { type }, market, symbols, { copy, room });
