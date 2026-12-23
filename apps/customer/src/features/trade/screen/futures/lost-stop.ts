import type { ProtectionView, VenueFill, VenueOrder, VenuePosition } from '../../venue-api';
import { parseAmount } from '../../../../shared/money';
import { exitOf } from './exit-figures';

const ENDED_WITH_POSITION = new Set(['position_closed', 'linked']);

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

const EXIT_RANK: Partial<Record<string, number>> = { triggered: 0, armed: 1 };
const placedMs = (p: ProtectionView) => (p.placedAt === null ? 0 : Date.parse(p.placedAt));

const exitsLiveFirst = (protections: readonly ProtectionView[]): readonly ProtectionView[] =>
  [...protections].sort((a, b) => (EXIT_RANK[a.status] ?? 2) - (EXIT_RANK[b.status] ?? 2) || placedMs(b) - placedMs(a));

export function ofOpenPosition(
  position: Pick<VenuePosition, 'symbol' | 'side' | 'size'>,
  protections: readonly ProtectionView[],
  fills: readonly Pick<VenueFill, 'symbol' | 'side' | 'amount' | 'filledAt' | 'venueClientOrderId'>[] | null,
): readonly ProtectionView[] {
  const listed = exitsLiveFirst(protections);
  if (fills === null || parseAmount(position.size) <= 0n) return listed;
  const began = positionStart(position, fills);
  if (began === null || !began.complete) return listed;
  return listed.filter(
    (p) =>
      p.status === 'armed' ||
      p.status === 'triggered' ||
      (p.placedAt !== null && Date.parse(p.placedAt) >= began.start) ||
      (p.parentClientOrderId !== null && began.orders.has(p.parentClientOrderId)),
  );
}

export function lostStop(
  position: Pick<VenuePosition, 'symbol' | 'side' | 'size'>,
  protections: readonly ProtectionView[] | null,
  fills: readonly Pick<VenueFill, 'symbol' | 'side' | 'amount' | 'filledAt' | 'venueClientOrderId'>[] | null,
  resting: readonly VenueOrder[] | null,
): ProtectionView | null {
  if (parseAmount(position.size) <= 0n || protections === null || fills === null || resting === null) return null;
  if (exitOf(position, resting, 'stop_loss')) return null;
  const closing = position.side === 'long' ? 'sell' : 'buy';
  const stops = protections.filter((p) => p.symbol === position.symbol && p.role === 'stop_loss' && p.side === closing);
  if (stops.some((p) => p.status === 'armed' || p.status === 'triggered')) return null;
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
