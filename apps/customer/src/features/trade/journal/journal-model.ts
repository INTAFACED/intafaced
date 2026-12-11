import { abs, add, formatAmount, isNegative, neg, parseAmount, SCALE, sub, ZERO } from '@intafaced/money-math';
import type { JournalTrade, TradeJournal } from '@intafaced/contracts/trade-journal-procedures';

/** One closed trade on both lines: what it made and what it counts keeping the person's rules, each running total after it. */
export interface EquityPoint {
  readonly trade: JournalTrade;
  readonly at: string;
  /** "What I made": the running total of every closed trade's net result, oldest first, after this one. */
  readonly made: string;
  /** "Keeping my rules": the same over each trade's result on the rules line. */
  readonly rules: string;
}

/**
 * The two lines of J-portfolio-19 #1, from the journal's own trades (svc-trade works out each trade's rules result,
 * record `@intafaced/contracts/trade-journal-procedures`): oldest closed first, each point the running totals after that
 * trade. Only trades with both results known are drawn (`left` counts the rest: a net the venue did not report, or a
 * rules result named incomplete), so both lines run over the same trades and the gap is the rules line's end less what
 * was made.
 */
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

/** A trade's fees: the venue's and our builder fee, each as the venue reports it. */
export const feesOf = (trade: JournalTrade): string => formatAmount(add(parseAmount(trade.venueFees), parseAmount(trade.builderFees)));

/** Where each line is drawn, in a 1000 by 240 plot: x by the point's place in time order, y on one scale for both lines. */
export function equityPlaces(points: readonly EquityPoint[]) {
  const W = 1000;
  const H = 240;
  const PAD = 12;
  // Floats for drawing only: every figure shown is the decimal string itself.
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

/** The figures the "how it was worked out" view names for one trade on the rules line. */
export function minusOneRLessFees(trade: JournalTrade): string | null {
  if (trade.rules.oneR === null) return null;
  return formatAmount(sub(sub(ZERO, parseAmount(trade.rules.oneR)), parseAmount(feesOf(trade))));
}

/** The decimal places of a price as the venue wrote it ("1407.25" → 2). */
const placesOf = (price: string) => price.split('.')[1]?.length ?? 0;

/**
 * A trade's average price (its entry or exit, size-weighted over its fills) as the journal shows it: to the finest price
 * step among the trade's own fills, half away from zero. svc-trade keeps the exact average for the trade's sums, so a
 * trade closed in parts can carry eighteen places; the fills are on the market's tick, so their places are the tick's.
 */
export function tradePrice(value: string, trade: Pick<JournalTrade, 'fills'>): string {
  const places = Math.min(18, Math.max(0, ...trade.fills.map((f) => placesOf(f.price))));
  const a = parseAmount(value);
  const step = SCALE / 10n ** BigInt(places);
  const q = abs(a) / step;
  const out = ((abs(a) % step) * 2n >= step ? q + 1n : q) * step;
  return formatAmount(isNegative(a) ? neg(out) : out);
}
