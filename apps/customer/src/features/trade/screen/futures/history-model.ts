import { coinName } from '@intafaced/contracts/coin-name';
import { parseAmount, formatAmount } from '../../../../shared/money';
import type { VenueFill, VenueFundingPayment } from '../../venue-api';
import type { VenueOrderHistoryEntry } from '../../venue/venue-fill-groups';
import { csvLine } from './history-csv';
import { closedTradesOf, type ClosedTrade } from './venue-history-logic';

export const HISTORY_RANGES = ['1D', '7D', '30D', '90D'] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];
export type HeldSide = 'long' | 'short';
export interface HistoryFilter {
  readonly range: HistoryRange;
  readonly market: string | null;
  readonly side: HeldSide | null;
}

const DAY_MS = 86_400_000;
const DAYS: Record<HistoryRange, number> = { '1D': 1, '7D': 7, '30D': 30, '90D': 90 };
export const rangeStart = (range: HistoryRange, now: number): number => now - DAYS[range] * DAY_MS;
export const inDeskFills = (range: HistoryRange): boolean => DAYS[range] <= 7;

export interface HistoryTrade extends ClosedTrade {
  readonly funding: string | null;
  readonly net: string | null;
}

function withFunding(
  trades: readonly ClosedTrade[],
  payments: readonly VenueFundingPayment[] | null,
  settledIn: (symbol: string) => string | null,
): HistoryTrade[] {
  const bySymbol = new Map<string, { at: number; side: HeldSide; amount: bigint; asset: string }[]>();
  for (const p of payments ?? []) {
    const one = { at: Date.parse(p.periodAt), side: p.side, amount: parseAmount(p.amount), asset: coinName(p.asset) };
    const list = bySymbol.get(p.symbol);
    if (list) list.push(one);
    else bySymbol.set(p.symbol, [one]);
  }
  return trades.map((trade) => {
    const unit = settledIn(trade.symbol);
    if (payments === null || trade.openedAt === null || unit === null) return { ...trade, funding: null, net: null };
    const from = Date.parse(trade.openedAt);
    const to = Date.parse(trade.closedAt);
    const paid = (bySymbol.get(trade.symbol) ?? []).filter((p) => p.side === trade.side && p.at > from && p.at <= to);
    if (paid.some((p) => p.asset !== unit)) return { ...trade, funding: null, net: null };
    const funding = paid.reduce((sum, p) => sum + p.amount, 0n);
    return {
      ...trade,
      funding: formatAmount(funding),
      net: trade.afterFees === null ? null : formatAmount(parseAmount(trade.afterFees) + funding),
    };
  });
}

function heldSideOfFills(fills: readonly VenueFill[]): ReadonlyMap<string, HeldSide> {
  const held = new Map<string, bigint>();
  const sides = new Map<string, HeldSide>();
  const oldestFirst = [...fills].sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
  for (const f of oldestFirst) {
    const was = f.positionBefore === undefined ? (held.get(f.symbol) ?? 0n) : parseAmount(f.positionBefore);
    const move = f.side === 'buy' ? parseAmount(f.amount) : -parseAmount(f.amount);
    const closesUnseen = was === 0n && f.realisedPnl !== null;
    sides.set(
      f.fillId,
      closesUnseen ? (move > 0n ? 'short' : 'long') : was !== 0n ? (was > 0n ? 'long' : 'short') : move > 0n ? 'long' : 'short',
    );
    held.set(f.symbol, closesUnseen ? 0n : was + move);
  }
  return sides;
}

export const heldSideOfOrder = ({ order }: VenueOrderHistoryEntry): HeldSide =>
  (order.side === 'buy') === !order.reduceOnly ? 'long' : 'short';

export function newestOf(...lists: readonly (readonly VenueFill[] | null | undefined)[]): VenueFill[] {
  const byId = new Map<string, VenueFill>();
  for (const list of lists) for (const f of list ?? []) byId.set(f.fillId, f);
  return [...byId.values()].reverse().sort((a, b) => Date.parse(b.filledAt) - Date.parse(a.filledAt));
}

export interface HistoryShown {
  readonly trades: HistoryTrade[];
  readonly fills: VenueFill[];
}

export function historyShown(
  fills: readonly VenueFill[],
  payments: readonly VenueFundingPayment[] | null,
  settledIn: (symbol: string) => string | null,
  { range, market, side }: HistoryFilter,
  now: number,
): HistoryShown {
  const from = rangeStart(range, now);
  const sides = side === null ? null : heldSideOfFills(fills);
  const trades = closedTradesOf(fills, settledIn).filter(
    (t) => Date.parse(t.closedAt) >= from && (market === null || t.symbol === market) && (side === null || t.side === side),
  );
  return {
    trades: withFunding(trades, payments, settledIn),
    fills: newestOf(fills).filter(
      (f) => Date.parse(f.filledAt) >= from && (market === null || f.symbol === market) && (sides === null || sides.get(f.fillId) === side),
    ),
  };
}

export interface HistorySum {
  readonly unit: string;
  readonly fees: string;
  readonly afterFees: string | null;
  readonly funding: string | null;
  readonly net: string | null;
}

export function sumOfTrades(trades: readonly HistoryTrade[]): HistorySum | null {
  const unit = trades[0]?.feeAsset ?? null;
  if (unit === null || trades.some((t) => t.feeAsset !== unit)) return null;
  const total = (read: (t: HistoryTrade) => string | null): string | null => {
    let sum = 0n;
    for (const t of trades) {
      const one = read(t);
      if (one === null) return null;
      sum += parseAmount(one);
    }
    return formatAmount(sum);
  };
  return {
    unit,
    fees: total((t) => formatAmount(parseAmount(t.venueFee) + parseAmount(t.builderFee)))!,
    afterFees: total((t) => t.afterFees),
    funding: total((t) => t.funding),
    net: total((t) => t.net),
  };
}

export const oneUnit = (assets: readonly (string | null)[]): string | null => {
  const [first = null] = assets;
  return first !== null && assets.every((a) => a === first) ? first : null;
};

export function tradesCsv(trades: readonly HistoryTrade[]): string {
  const head = [
    'market',
    'side',
    'size',
    'opened_at',
    'closed_at',
    'entry',
    'exit',
    'realised',
    'venue_fee',
    'our_fee',
    'funding',
    'net',
    'asset',
  ];
  return file([
    head,
    ...trades.map((t) => [
      t.symbol,
      t.side,
      t.size,
      t.openedAt,
      t.closedAt,
      t.entry,
      t.exit,
      t.realised,
      t.venueFee,
      t.builderFee,
      t.funding,
      t.net,
      t.feeAsset,
    ]),
  ]);
}

export function fillsCsv(fills: readonly VenueFill[]): string {
  const head = [
    'time',
    'market',
    'side',
    'price',
    'amount',
    'role',
    'venue_fee',
    'our_fee',
    'fee_asset',
    'realised',
    'fill_id',
    'order_id',
  ];
  return file([
    head,
    ...fills.map((f) => [
      f.filledAt,
      f.symbol,
      f.side,
      f.price,
      f.amount,
      f.role,
      f.venueFee,
      f.builderFee,
      coinName(f.feeAsset),
      f.realisedPnl,
      f.fillId,
      f.venueClientOrderId,
    ]),
  ]);
}

export function ordersCsv(rows: readonly VenueOrderHistoryEntry[]): string {
  const head = ['placed_at', 'market', 'side', 'type', 'status', 'price', 'amount', 'filled', 'average_price', 'reduce_only', 'order_id'];
  return file([
    head,
    ...rows.map(({ order: o, placedAt }) => [
      placedAt,
      o.symbol,
      o.side,
      o.type,
      o.status,
      o.trigger?.price ?? o.price,
      o.amount,
      o.filled,
      o.averagePrice,
      String(o.reduceOnly),
      o.venueClientOrderId ?? o.venueOrderId,
    ]),
  ]);
}

const file = (lines: readonly (readonly (string | null)[])[]) => lines.map(csvLine).join('\r\n') + '\r\n';
