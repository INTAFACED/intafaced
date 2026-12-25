import type { ProtectionView, VenueFill, VenueOrder, VenuePosition } from '../../venue-api';
import { parseAmount } from '../../../../shared/money';
import { exitOf } from './exit-figures';

const ENDED_WITH_POSITION = new Set(['position_closed', 'linked']);

type FillLike = Pick<VenueFill, 'symbol' | 'side' | 'amount' | 'filledAt' | 'venueClientOrderId'>;
interface IndexedFill {
  readonly fill: FillLike;
  readonly at: number;
}
const fillsBySymbolCache = new WeakMap<readonly FillLike[], ReadonlyMap<string, readonly IndexedFill[]>>();
const EMPTY_FILLS: readonly IndexedFill[] = [];

function fillsForSymbol(fills: readonly FillLike[], symbol: string): readonly IndexedFill[] {
  let bySymbol = fillsBySymbolCache.get(fills);
  if (!bySymbol) {
    const grouped = new Map<string, IndexedFill[]>();
    for (const fill of fills) {
      const entry: IndexedFill = { fill, at: Date.parse(fill.filledAt) };
      const list = grouped.get(fill.symbol);
      if (list) list.push(entry);
      else grouped.set(fill.symbol, [entry]);
    }
    for (const list of grouped.values()) list.sort((a, b) => b.at - a.at);
    bySymbol = grouped;
    fillsBySymbolCache.set(fills, bySymbol);
  }
  return bySymbol.get(symbol) ?? EMPTY_FILLS;
}

const stopProtectionsCache = new WeakMap<readonly ProtectionView[], ReadonlyMap<string, readonly ProtectionView[]>>();
const EMPTY_PROTECTIONS: readonly ProtectionView[] = [];

function stopProtectionsFor(protections: readonly ProtectionView[], symbol: string, side: 'buy' | 'sell'): readonly ProtectionView[] {
  let byKey = stopProtectionsCache.get(protections);
  if (!byKey) {
    const grouped = new Map<string, ProtectionView[]>();
    for (const p of protections) {
      if (p.role !== 'stop_loss') continue;
      const key = `${p.symbol}\0${p.side}`;
      const list = grouped.get(key);
      if (list) list.push(p);
      else grouped.set(key, [p]);
    }
    byKey = grouped;
    stopProtectionsCache.set(protections, byKey);
  }
  return byKey.get(`${symbol}\0${side}`) ?? EMPTY_PROTECTIONS;
}

export function positionStart(
  position: Pick<VenuePosition, 'symbol' | 'side' | 'size'>,
  fills: readonly FillLike[],
): { start: number; orders: ReadonlySet<string>; complete: boolean } | null {
  const own = fillsForSymbol(fills, position.symbol);
  if (own.length === 0) return null;
  const orders = new Set<string>();
  let held = position.side === 'long' ? parseAmount(position.size) : -parseAmount(position.size);
  for (const { fill: f, at } of own) {
    if (f.venueClientOrderId) orders.add(f.venueClientOrderId);
    const before = held - (f.side === 'buy' ? parseAmount(f.amount) : -parseAmount(f.amount));
    if (before === 0n || before > 0n !== held > 0n) return { start: at, orders, complete: true };
    held = before;
  }
  return { start: own[own.length - 1]!.at, orders, complete: false };
}

export function lostStop(
  position: Pick<VenuePosition, 'symbol' | 'side' | 'size'>,
  protections: readonly ProtectionView[] | null,
  fills: readonly FillLike[] | null,
  resting: readonly VenueOrder[] | null,
): ProtectionView | null {
  if (parseAmount(position.size) <= 0n || protections === null || fills === null || resting === null) return null;
  if (exitOf(position, resting, 'stop_loss')) return null;
  const closing = position.side === 'long' ? 'sell' : 'buy';
  const stops = stopProtectionsFor(protections, position.symbol, closing);
  if (stops.length === 0 || stops.some((p) => p.status === 'armed' || p.status === 'triggered')) return null;
  const began = positionStart(position, fills);
  if (began === null) return null;
  const lost = stops.filter(
    (p) =>
      p.status === 'cancelled' &&
      !ENDED_WITH_POSITION.has(p.cancelReason ?? '') &&
      (p.cancelReason !== 'entry_ended' || began.orders.has(p.parentClientOrderId ?? '')) &&
      p.placedAt !== null &&
      (Date.parse(p.placedAt) >= began.start || (p.parentClientOrderId !== null && began.orders.has(p.parentClientOrderId))),
  );
  return lost.sort((a, b) => Date.parse(b.placedAt!) - Date.parse(a.placedAt!))[0] ?? null;
}
