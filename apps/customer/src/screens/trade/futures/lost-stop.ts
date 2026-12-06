import type { ProtectionView, VenueFill, VenuePosition } from '../../../features/trade/venue-api';
import { parseAmount } from '../../../shared/money';

/** Why the venue cancelled a stop with the position it closed, so the stop was not lost from an open position. */
const ENDED_WITH_POSITION = new Set(['position_closed', 'linked']);

/**
 * When the open `position` began, from the account's fills, newest first: the fill that took it from flat (or flipped
 * it) is its start. `start` is that fill's time and `orders` every order that filled into it since. When the fills read
 * does not reach back that far, `start` is the oldest fill read and `complete` is false: nothing older is claimed.
 */
export function positionStart(
  position: Pick<VenuePosition, 'symbol' | 'side' | 'size'>,
  fills: readonly Pick<VenueFill, 'symbol' | 'side' | 'amount' | 'filledAt' | 'venueClientOrderId'>[],
): { start: number; orders: ReadonlySet<string>; complete: boolean } | null {
  const own = fills.filter((f) => f.symbol === position.symbol).sort((a, b) => Date.parse(b.filledAt) - Date.parse(a.filledAt));
  if (own.length === 0) return null;
  const orders = new Set<string>();
  let held = position.side === 'long' ? parseAmount(position.size) : -parseAmount(position.size);
  for (const f of own) {
    if (f.venueClientOrderId) orders.add(f.venueClientOrderId);
    const before = held - (f.side === 'buy' ? parseAmount(f.amount) : -parseAmount(f.amount));
    if (before === 0n || before > 0n !== held > 0n) return { start: Date.parse(f.filledAt), orders, complete: true };
    held = before;
  }
  return { start: Date.parse(own[own.length - 1]!.filledAt), orders, complete: false };
}

/**
 * The stop an open position had and has lost: with no stop armed or firing on its closing side now, the
 * newest stop placed for this position (after it opened, or attached to an order that filled into it) that was then
 * cancelled while it stayed open: by hand, or at the venue. A stop the venue ended with an earlier position, or one the
 * other leg of its pair filled first, is not counted; with no fills read, or no time on a stop, nothing is claimed.
 */
export function lostStop(
  position: Pick<VenuePosition, 'symbol' | 'side' | 'size'>,
  protections: readonly ProtectionView[],
  fills: readonly Pick<VenueFill, 'symbol' | 'side' | 'amount' | 'filledAt' | 'venueClientOrderId'>[] | null,
): ProtectionView | null {
  if (parseAmount(position.size) <= 0n || fills === null) return null;
  const closing = position.side === 'long' ? 'sell' : 'buy';
  const stops = protections.filter((p) => p.symbol === position.symbol && p.role === 'stop_loss' && p.side === closing);
  if (stops.some((p) => p.status === 'armed' || p.status === 'triggered')) return null;
  const began = positionStart(position, fills);
  if (began === null) return null;
  const lost = stops.filter(
    (p) =>
      p.status === 'cancelled' &&
      !ENDED_WITH_POSITION.has(p.cancelReason ?? '') &&
      p.placedAt !== null &&
      (Date.parse(p.placedAt) >= began.start || (p.parentClientOrderId !== null && began.orders.has(p.parentClientOrderId))),
  );
  return lost.sort((a, b) => Date.parse(b.placedAt!) - Date.parse(a.placedAt!))[0] ?? null;
}
