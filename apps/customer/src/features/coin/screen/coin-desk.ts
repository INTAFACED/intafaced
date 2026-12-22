import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { shockOf } from '../../../shared/trace';
import { dec, ratio, str, times, type Candle, type TickerRow } from './deps';

export type HoldingLine = {
  key: string;
  kind: 'spot' | 'long' | 'short';
  leverageBps: number | null;
  units: string | null;
  entry: string | null;
  exposure: string | null;
  open: string | null;
  day: string | null;
  move: string | null;
};

const dayStep = (ticker: TickerRow | null) => {
  const last = dec(ticker?.last ?? null),
    open = dec(ticker?.open24h ?? null);
  return last === null || open === null ? null : last - open;
};

const sum = (values: readonly (string | null)[]) => {
  let total = 0n;
  for (const value of values) {
    const read = dec(value);
    if (read === null) return null;
    total += read;
  }
  return str(total);
};

/** What the person holds of the coin itself. Held coins without a price keep their amount and have no value, never "0". */
export function spotHeld(
  row: { amount: string; usdValue: string | null } | null,
  holds: { total: string; usdValue: string | null } | null,
  holdsKnown: boolean,
): { units: string | null; value: string | null } {
  if (row) return { units: row.amount, value: row.usdValue };
  if (holds) return { units: holds.total, value: holds.usdValue };
  return holdsKnown ? { units: '0', value: '0' } : { units: null, value: null };
}

export function holdingLines({
  spot,
  positions,
  spotTicker,
  perpTicker,
  move,
}: {
  spot: { units: string | null; value: string | null; entry: string | null; open: string | null } | null;
  positions: readonly VenuePosition[];
  spotTicker: TickerRow | null;
  perpTicker: TickerRow | null;
  move: number;
}): { lines: HoldingLine[]; combined: HoldingLine | null } {
  const lines: HoldingLine[] = [];
  const spotUnits = dec(spot?.units ?? null);
  if (spot && spotUnits !== null && spotUnits > 0n) {
    const step = dayStep(spotTicker);
    lines.push({
      key: 'spot',
      kind: 'spot',
      leverageBps: null,
      units: spot.units,
      entry: spot.entry,
      exposure: spot.value,
      open: spot.open,
      day: step === null ? null : str(times(spotUnits, step)),
      move: shockOf(spot.value, move),
    });
  }
  for (const position of positions) {
    const size = dec(position.size),
      mark = dec(position.markPrice);
    const signed = size === null ? null : position.side === 'short' ? -size : size;
    const step = dayStep(perpTicker);
    const exposure = signed === null || mark === null ? null : times(signed, mark);
    lines.push({
      key: `${position.symbol}:${position.side}`,
      kind: position.side,
      leverageBps: position.leverageBps,
      units: signed === null ? null : str(signed),
      entry: position.entryPrice,
      exposure: exposure === null ? null : str(exposure),
      open: position.unrealisedPnl,
      day: signed === null || step === null ? null : str(times(signed, step)),
      move: shockOf(exposure, move),
    });
  }
  if (lines.length === 0) return { lines, combined: null };
  const combined: HoldingLine = {
    key: 'combined',
    kind: 'spot',
    leverageBps: null,
    units: sum(lines.map((line) => line.units)),
    entry: null,
    exposure: sum(lines.map((line) => line.exposure)),
    open: sum(lines.map((line) => line.open)),
    day: sum(lines.map((line) => line.day)),
    move: sum(lines.map((line) => line.move)),
  };
  return { lines, combined };
}

const DAY_MS = 86_400_000;

export const RETURN_DAYS = { '1W': 7, '1M': 30, '3M': 90, '1Y': 365 } as const;

export function returnSince(daily: readonly Candle[] | null, last: string | null, days: number, nowMs: number): string | null {
  const price = dec(last);
  if (daily === null || price === null) return null;
  const cut = nowMs - days * DAY_MS;
  let base: bigint | null = null;
  for (const candle of daily) {
    if (candle.filled || candle.t > cut) continue;
    base = dec(candle.c);
  }
  if (base === null || base <= 0n) return null;
  const change = ratio(price - base, base);
  return change === null ? null : str(change);
}

export function equityAtRisk(positions: readonly VenuePosition[]): string | null {
  return positions.length === 0 ? null : sum(positions.map((p) => p.margin));
}

export function nearestLiquidation(positions: readonly VenuePosition[]): string | null {
  let nearest: { price: bigint; gap: bigint } | null = null;
  for (const p of positions) {
    const price = p.liquidationPrice?.known ? dec(p.liquidationPrice.value) : null;
    const mark = dec(p.markPrice);
    if (price === null || mark === null) continue;
    const gap = p.side === 'short' ? price - mark : mark - price;
    if (nearest === null || gap < nearest.gap) nearest = { price, gap };
  }
  return nearest === null ? null : str(nearest.price);
}
