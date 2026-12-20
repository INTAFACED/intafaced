import type { DeskLinkContext, DeskPanel, DeskWorkspaceV2 as Desk } from '@intafaced/contracts/desk-layouts-preferences';
import { drawable, withSettings, addPanel, unlink, marketOf, type PerpPanelType } from '../perps/layouts';

// Each saved panel uses the existing 24 by 24 layout contract. Geometry changes only
// when the trader creates or edits a layout. Window size never rewrites a saved desk.
export type Plan = 'trade' | 'focus' | 'timeframes' | number;
type Options = {
  market: DeskLinkContext;
  others: readonly string[];
  width: number;
  plan: Plan;
  chart?: DeskPanel['settings'];
  watch?: boolean;
  book?: boolean;
};
export function summitDesk({ market, others, width, plan, chart = {}, watch = true, book = true }: Options): Desk {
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
  const ticket = width < 1260 ? 7 : width < 1700 ? 5 : width < 2350 ? 4 : 3;
  const right = end - ticket;
  const rail = watch && width >= 1240 ? (width < 1650 ? 4 : 3) : 0;
  const bottom = 18;
  add('order-entry', 'order', right, 0, ticket, 24, { summitCustom: true, summitGrid: true, summitPlan: plan });
  if (rail) {
    add('account', 'equity', left, 0, rail, 6);
    add('watchlist', 'markets', left, 6, rail, 12);
  }
  const orders = width >= 1900 ? Math.min(7, Math.floor((right - left) / 3)) : 0;
  // On a compact desktop keep equity and its privacy control below the chart.
  const dock = watch && !rail ? 5 : 0;
  if (dock) add('account', 'equity', left, bottom, dock, 6);
  add('positions', 'positions', left + dock, bottom, right - left - orders - dock, 6);
  if (orders) add('orders', 'orders', right - orders, bottom, orders, 6);
  const depth = plan === 'trade' && book ? (width < 1240 ? 6 : width < 1650 ? 4 : 3) : 0;
  const tape = depth && width >= 1900 ? 3 : 0;
  if (depth) add('depth', 'depth', right - depth - (wings ? 0 : tape), 0, depth, wings ? 12 : bottom);
  if (tape) add('tape', 'tape', right - tape, wings ? 12 : 0, tape, wings ? 6 : bottom);
  const x = left + rail;
  const widthForCharts = right - (wings ? 0 : tape) - depth - x;
  const count = plan === 'timeframes' ? 4 : plan === 'focus' ? 2 : plan === 'trade' ? 1 : plan;
  if (!Number.isInteger(count) || count < 1 || count > 8) throw new RangeError('Choose one to eight charts.');
  const first = count <= 2 ? count : Math.ceil(count / 2);
  const other = (index: number) => others[index % others.length] ?? market.symbol;
  for (let i = 0; i < count; i++) {
    const row = i < first ? 0 : 1,
      cols = row === 0 ? first : count - first;
    const col = row === 0 ? i : i - first;
    const start = Math.round((widthForCharts * col) / cols);
    const finish = Math.round((widthForCharts * (col + 1)) / cols);
    const linked = !i || plan === 'timeframes' || plan === 'focus';
    const interval =
      plan === 'timeframes'
        ? ['5m', '15m', '1h', '4h'][i]!
        : plan === 'focus' && i
          ? ['4h', '1d'].includes(String(chart.interval))
            ? '15m'
            : '4h'
          : String(chart.interval || '1h');
    add(
      'chart',
      i ? 'chart-' + (i + 1) : 'chart',
      x + start,
      row * 9,
      finish - start,
      count <= 2 ? bottom : 9,
      { interval, ma20: !!chart.ma20, ema9: !!chart.ema9, summitZoom: Number(chart.summitZoom || 5.6) },
      linked ? undefined : other(i - 1),
    );
  }
  if (wings) {
    add('scanner', 'scanner', 0, 0, 3, 6);
    add('scanner', 'losers', 3, 0, 3, 6, { summitView: 'losers' });
    for (let i = 0; i < 6; i++)
      add('chart', 'chart-' + (i + count + 1), i < 3 ? 0 : 3, 6 + 6 * (i % 3), 3, 6, { interval: '1h' }, other(i));
    add('account', 'exposure', 21, 0, 3, 6, { summitView: 'exposure' });
    add('positions', 'protection', 21, 6, 3, 6, { summitView: 'protection' });
    add('pnl', 'pnl', 21, 12, 3, 6);
    add('closed-trades', 'history', 21, 18, 3, 6);
  }
  return desk;
}

export function whole(desk: Desk) {
  return desk.panels.some((p) => p.type === 'order-entry' && p.settings.summitGrid === true);
}

// Keep old personal arrangements intact. Expand a copy only on explicit request.
export function includeDocks(previous: Desk, market: DeskLinkContext, width: number): Desk | null {
  if (whole(previous)) return previous;
  const old = previous.panels.find((p) => p.type === 'order-entry');
  if (!old) return null;
  const base = summitDesk({ market, width, others: [], plan: 1, watch: old.settings.summitRail !== false });
  const area = base.panels.find((p) => p.type === 'chart')!.grid;
  const placed = previous.panels.filter((p) => p !== old);
  const docks = base.panels.filter((p) => p.type !== 'chart' && !placed.some((a) => a.id === p.id));
  const members = { ...previous.links?.members };
  for (const p of docks) members[p.id] = 'green';
  const scaleX = (n: number) => Math.round((n * area.w) / 24);
  const scaleY = (n: number) => Math.round((n * area.h) / 24);
  const panels = placed.map((p) => {
    const { x, y, w, h } = p.grid;
    return { ...p, grid: { x: area.x + scaleX(x), y: scaleY(y), w: scaleX(x + w) - scaleX(x), h: scaleY(y + h) - scaleY(y) } };
  });
  const result: Desk = {
    v: 2,
    columns: 24,
    panels: [...docks, ...panels],
    links: { members, groups: { ...previous.links?.groups, green: market } },
  };
  return drawable(result) ? result : null;
}

export function splitForPanel(desk: Desk, host: DeskPanel, panel: Pick<DeskPanel, 'id' | 'type' | 'settings'>, stacked: boolean) {
  const g = host.grid;
  const cut = Math.floor((stacked ? g.h : g.w) / 2);
  const kept = stacked ? { ...g, h: g.h - cut } : { ...g, w: g.w - cut };
  const added = stacked ? { ...g, y: g.y + kept.h, h: cut } : { ...g, x: g.x + kept.w, w: cut };
  return [...desk.panels.map((p) => (p.id === host.id ? { ...p, grid: kept } : p)), { ...panel, grid: added }];
}

export function addIndependent(desk: Desk, type: PerpPanelType, market: DeskLinkContext, symbols: readonly string[], copy?: DeskPanel) {
  const next = addPanel(desk, type, market);
  if (next === desk || !['chart', 'depth', 'tape'].includes(type)) return next;
  const used = new Set(desk.panels.filter((p) => p.type === 'chart').map((p) => marketOf(desk, p, market).symbol));
  const symbol = copy
    ? marketOf(desk, copy, market).symbol
    : type === 'chart'
      ? (symbols.find((s) => !used.has(s)) ?? market.symbol)
      : market.symbol;
  const id = next.panels.at(-1)!.id;
  // Make room beside the requested chart before shrinking a full-width records table.
  let placed = next;
  if (type === 'chart') {
    const host = copy ?? desk.panels.filter((p) => p.type === 'chart').sort((a, b) => b.grid.w * b.grid.h - a.grid.w * a.grid.h)[0];
    if (host && (host.grid.w >= 6 || host.grid.h >= 6)) {
      const moved = { ...next, panels: splitForPanel(desk, host, next.panels.at(-1)!, host.grid.w < 8 && host.grid.h >= 6) };
      if (drawable(moved)) placed = moved;
    }
  }
  return withSettings(unlink(placed, id, market), id, { ...copy?.settings, symbol, sync: { interval: false } });
}
