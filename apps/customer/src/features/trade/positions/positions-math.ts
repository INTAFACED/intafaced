import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { SCALE, add, dec, ratio, str, sub, times, toFixedString, ZERO, type Scaled } from '../../../data/decimal';
import type { VenueFill, VenueMarket, VenuePosition } from '../venue-api';

const num = (value: string): Scaled => dec(value) ?? ZERO;

export function notional(p: VenuePosition): string {
  return str(times(num(p.size), num(p.markPrice)));
}

export interface PositionTotals {
  readonly count: number;
  readonly notional: string;
  readonly margin: string;
  readonly unrealisedPnl: string;
}

export function totalsOf(rows: readonly VenuePosition[]): PositionTotals {
  let n = ZERO;
  let m = ZERO;
  let u = ZERO;
  for (const p of rows) {
    n = add(n, times(num(p.size), num(p.markPrice)));
    m = add(m, num(p.margin));
    u = add(u, num(p.unrealisedPnl));
  }
  return { count: rows.length, notional: str(n), margin: str(m), unrealisedPnl: str(u) };
}

export function openingFees(p: VenuePosition, fills: readonly VenueFill[]): string {
  const mine = fills
    .filter((f) => f.symbol === p.symbol)
    .slice()
    .sort((a, b) => a.filledAt.localeCompare(b.filledAt));
  let size = ZERO;
  let fees = ZERO;
  for (const f of mine) {
    const amount = num(f.amount);
    const paid = add(num(f.venueFee), num(f.builderFee));
    if (f.realisedPnl === null) {
      size = add(size, amount);
      fees = add(fees, paid);
      continue;
    }
    const left = sub(size, amount);
    if (left === ZERO) {
      size = ZERO;
      fees = ZERO;
      continue;
    }
    if (left < ZERO) {
      size = sub(ZERO, left);
      fees = ratio(times(paid, size), amount) ?? ZERO;
      continue;
    }
    fees = ratio(times(fees, left), size) ?? ZERO;
    size = left;
  }
  return str(fees);
}

export function breakEven(p: VenuePosition, fills: readonly VenueFill[]): string {
  const perUnit = ratio(num(openingFees(p, fills)), num(p.size)) ?? ZERO;
  return str(p.side === 'long' ? add(num(p.entryPrice), perUnit) : sub(num(p.entryPrice), perUnit));
}

export function marginRatio(p: VenuePosition): string | null | 'liquidation' {
  if (!p.maintenanceMargin?.known) return null;
  const equity = add(num(p.margin), num(p.unrealisedPnl));
  if (equity <= ZERO) return 'liquidation';
  const r = ratio(times(num(p.maintenanceMargin.value), 100n * SCALE), equity) ?? ZERO;
  return toFixedString(r, 2);
}

export function pnlFormula(p: VenuePosition): { words: 'long' | 'short'; mark: string; entry: string; size: string; result: string } {
  const diff = p.side === 'long' ? sub(num(p.markPrice), num(p.entryPrice)) : sub(num(p.entryPrice), num(p.markPrice));
  return { words: p.side, mark: p.markPrice, entry: p.entryPrice, size: p.size, result: str(times(diff, num(p.size))) };
}

export function productOf(market: VenueMarket | undefined): 'stock_perpetual' | 'perpetual' | 'unknown' {
  if (!market) return 'unknown';
  if (market.kind !== 'perpetual') return 'unknown';
  if (!market.session.known) return 'perpetual';
  return (market.session.value.schedule?.covers ?? 'stocks') === 'stocks' ? 'stock_perpetual' : 'perpetual';
}

export function leverageBpsOfTimes(text: string): number | null {
  const t = text.trim();
  if (!/^[1-9]\d{0,3}$/.test(t)) return null;
  return Number(t) * 10_000;
}

export function percentOf(fraction: string): string {
  return str(num(fraction) * 100n);
}

export type StopAt =
  { readonly ok: true; readonly trigger: string } | { readonly ok: false; readonly why: 'level' | 'unpublished' | 'crossed' };

export function preLiquidationStop(p: VenuePosition, levelPercent: string, tickSize: string): StopAt {
  const level = dec(levelPercent.trim());
  if (level === null || level <= ZERO || level >= 100n * SCALE) return { ok: false, why: 'level' };
  if (!p.maintenanceMargin?.known) return { ok: false, why: 'unpublished' };
  const size = num(p.size);
  if (size <= ZERO || num(tickSize) <= ZERO) return { ok: false, why: 'unpublished' };
  const equityAt = ratio(times(num(p.maintenanceMargin.value), 100n * SCALE), level) ?? ZERO;
  const move = ratio(sub(equityAt, num(p.margin)), size) ?? ZERO;
  const exact = p.side === 'long' ? add(num(p.entryPrice), move) : sub(num(p.entryPrice), move);
  if (exact <= ZERO) return { ok: false, why: 'crossed' };
  let rounded: string;
  try {
    rounded = onVenuePriceRule(str(exact), tickSize.trim(), p.side === 'long' ? 'up' : 'down');
  } catch {
    return { ok: false, why: 'unpublished' };
  }
  const trigger = num(rounded);
  const mark = num(p.markPrice);
  if (trigger <= ZERO || (p.side === 'long' ? trigger >= mark : trigger <= mark)) return { ok: false, why: 'crossed' };
  return { ok: true, trigger: str(trigger) };
}
