import { abs, add, formatAmount, isNegative, mul, neg, parseAmount, SCALE, sub, ZERO } from '@intafaced/money-math';
import type { JournalTrade, TradeJournal } from '@intafaced/contracts/trade-journal-procedures';

export interface EquityPoint {
  readonly trade: JournalTrade;
  readonly at: string;
  readonly made: string;
  readonly rules: string;
}

export function equityOf(journal: TradeJournal): {
  points: readonly EquityPoint[];
  made: string;
  rules: string;
  gap: string;
  left: number;
} {
  const ordered = [...journal.trades].sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt));
  let made = ZERO;
  let rules = ZERO;
  const points = ordered.flatMap((trade) => {
    if (trade.netPnl === null || trade.rules.netPnl === null) return [];
    made = add(made, parseAmount(trade.netPnl));
    rules = add(rules, parseAmount(trade.rules.netPnl));
    return [{ trade, at: trade.closedAt, made: formatAmount(made), rules: formatAmount(rules) }];
  });
  return {
    points,
    made: formatAmount(made),
    rules: formatAmount(rules),
    gap: formatAmount(sub(rules, made)),
    left: ordered.length - points.length,
  };
}

export const feesOf = (trade: JournalTrade): string => formatAmount(add(parseAmount(trade.venueFees), parseAmount(trade.builderFees)));

export function equityPlaces(points: readonly EquityPoint[]) {
  const W = 1000;
  const H = 240;
  const PAD = 12;
  const values = [0, ...points.flatMap((p) => [parseFloat(p.made), parseFloat(p.rules)])];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || 1;
  const x = (i: number) => (points.length <= 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (points.length - 1));
  const y = (v: string) => H - PAD - ((parseFloat(v) - low) * (H - 2 * PAD)) / span;
  return {
    width: W,
    height: H,
    zeroY: y('0'),
    made: points.map((p, i) => ({ x: x(i), y: y(p.made) })),
    rules: points.map((p, i) => ({ x: x(i), y: y(p.rules) })),
  };
}

export function minusOneRLessFees(trade: JournalTrade): string | null {
  if (trade.rules.oneR === null) return null;
  return formatAmount(sub(sub(ZERO, parseAmount(trade.rules.oneR)), parseAmount(feesOf(trade))));
}

const placesOf = (price: string) => price.split('.')[1]?.length ?? 0;

export function tradePrice(value: string, trade: Pick<JournalTrade, 'fills'>): string {
  const places = Math.min(18, Math.max(0, ...trade.fills.map((f) => placesOf(f.price))));
  const a = parseAmount(value);
  const step = SCALE / 10n ** BigInt(places);
  const q = abs(a) / step;
  const out = ((abs(a) % step) * 2n >= step ? q + 1n : q) * step;
  return formatAmount(isNegative(a) ? neg(out) : out);
}

/**
 * The person's own figures to decide with, from their journal (J-portfolio-19 #8): their latest trade with a stop set
 * before entry (its stop, entry and 1R), and their latest trade's size and value at entry. Nothing here is set by us.
 */
export interface OwnFigures {
  readonly read: number;
  readonly withStop: number;
  readonly stop: { readonly trade: JournalTrade; readonly oneR: string } | null;
  readonly size: { readonly trade: JournalTrade; readonly value: string } | null;
}

export function ownFigures(journal: TradeJournal): OwnFigures {
  const latestFirst = [...journal.trades].sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
  const stopped = latestFirst.flatMap((t) => (t.plannedStop !== null && t.risk !== null ? [{ trade: t, oneR: t.risk }] : []));
  const last = latestFirst[0];
  return {
    read: latestFirst.length,
    withStop: stopped.length,
    stop: stopped[0] ?? null,
    size: last ? { trade: last, value: formatAmount(mul(parseAmount(last.entryPrice), parseAmount(last.size))) } : null,
  };
}
