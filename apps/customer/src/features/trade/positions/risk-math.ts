import { SCALE, add, dec, ratio, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { VenueFundingPayment, VenuePosition } from '../venue-api';

const MOVES = [-10, -5, -2, 2, 5, 10] as const;

const fraction = (percent: number): Scaled => (BigInt(Math.round(percent * 100)) * SCALE) / 10_000n;
const value = (text: string | null | undefined): Scaled | null => dec(text);

/** External: What a move of the mark by `percent` does to one linear perpetual: the size times the price change, against a short. */
export function moveImpact(p: VenuePosition, percent: number): string | null {
  const size = value(p.size);
  const mark = value(p.markPrice);
  if (size === null || mark === null) return null;
  const change = times(times(size, mark), fraction(percent));
  return str(p.side === 'long' ? change : -change);
}

/** External: How far the mark can move against the position before the venue's liquidation price, as a fraction of the mark. */
export function liquidationDistance(p: VenuePosition): string | null {
  if (!p.liquidationPrice.known) return null;
  const mark = value(p.markPrice);
  const liquidation = value(p.liquidationPrice.value);
  if (mark === null || liquidation === null || mark === ZERO) return null;
  const room = p.side === 'long' ? sub(mark, liquidation) : sub(liquidation, mark);
  const share = ratio(room, mark);
  return share === null ? null : str(share);
}

function liquidatedBy(p: VenuePosition, percent: number): boolean | null {
  const distance = value(liquidationDistance(p));
  if (distance === null) return null;
  const against = p.side === 'long' ? -fraction(percent) : fraction(percent);
  return against >= distance;
}

export type Scenario = {
  readonly percent: number;
  readonly impact: string | null;
  readonly equityAfter: string | null;
  readonly liquidated: readonly string[];
  readonly unknown: number;
};

export function scenarios(positions: readonly VenuePosition[], equity: string | null, moves: readonly number[] = MOVES): Scenario[] {
  return moves.map((percent) => {
    let total: Scaled | null = ZERO;
    const liquidated: string[] = [];
    let unknown = 0;
    for (const p of positions) {
      const impact = value(moveImpact(p, percent));
      total = total === null || impact === null ? null : add(total, impact);
      const hit = liquidatedBy(p, percent);
      if (hit === null) unknown += 1;
      else if (hit) liquidated.push(p.symbol);
    }
    const start = value(equity);
    return {
      percent,
      impact: total === null ? null : str(total),
      equityAfter: total === null || start === null ? null : str(add(start, total)),
      liquidated,
      unknown,
    };
  });
}

export type Sides = {
  readonly long: string | null;
  readonly short: string | null;
  readonly net: string | null;
  readonly gross: string | null;
};

const UNKNOWN_SIDES: Sides = { long: null, short: null, net: null, gross: null };

export function sidesOf(positions: readonly VenuePosition[]): Sides {
  let long = ZERO;
  let short = ZERO;
  for (const p of positions) {
    const size = value(p.size);
    const mark = value(p.markPrice);
    if (size === null || mark === null) return UNKNOWN_SIDES;
    if (p.side === 'long') long = add(long, times(size, mark));
    else short = add(short, times(size, mark));
  }
  return { long: str(long), short: str(short), net: str(sub(long, short)), gross: str(add(long, short)) };
}

export function nearestLiquidation(positions: readonly VenuePosition[]): { symbol: string; distance: string } | null {
  let best: { symbol: string; distance: string; at: Scaled } | null = null;
  for (const p of positions) {
    const distance = liquidationDistance(p);
    const at = value(distance);
    if (distance === null || at === null) continue;
    if (best === null || at < best.at) best = { symbol: p.symbol, distance, at };
  }
  return best === null ? null : { symbol: best.symbol, distance: best.distance };
}

/** External: Funding one venue reports for each of its markets over the window read: a negative sum is funding paid. */
export function fundingBySymbol(payments: readonly VenueFundingPayment[]): Map<string, string> {
  const sums = new Map<string, Scaled>();
  for (const payment of payments) {
    const amount = value(payment.amount);
    if (amount === null) continue;
    sums.set(payment.symbol, add(sums.get(payment.symbol) ?? ZERO, amount));
  }
  return new Map([...sums].map(([symbol, sum]) => [symbol, str(sum)]));
}

export type PositionsRead = 'reading' | 'known' | 'unread';

export function positionsRead(reads: readonly { readonly positions: unknown; readonly kept?: boolean }[] | null): PositionsRead {
  if (reads === null) return 'reading';
  return reads.every((read) => read.positions !== null && !read.kept) ? 'known' : 'unread';
}

export function sumOfText(values: readonly (string | null | undefined)[]): string | null {
  let total = ZERO;
  for (const text of values) {
    const amount = value(text);
    if (amount === null) return null;
    total = add(total, amount);
  }
  return str(total);
}

export function shareOf(part: string | null, whole: string | null): string | null {
  const a = value(part);
  const b = value(whole);
  if (a === null || b === null || b === ZERO) return null;
  const share = ratio(a, b);
  return share === null ? null : str(share);
}
