import { formatAmount, parseAmount } from '../../../../shared/money';
import type { ProtectionView, VenueOrder, VenuePosition } from '../../venue-api';
import { samePrice } from './exit-figures';
import { closingSide } from './venue-protect-logic';

export interface StopLost {
  readonly position: VenuePosition;
  readonly covers: string | null;
}

export interface CancelTerms {
  readonly removesStop?: true;
}

export const samePosition = (was: VenuePosition | null, now: VenuePosition | null): boolean =>
  was === null ? now === null : now !== null && was.side === now.side && samePrice(was.size, now.size);

export const isStopOf = (position: Pick<VenuePosition, 'symbol' | 'side'>, o: VenueOrder): boolean =>
  o.symbol === position.symbol &&
  o.reduceOnly &&
  o.side === closingSide(position.side) &&
  o.trigger?.role === 'stop_loss' &&
  o.trigger.state === 'waiting';

export const isEngineStopOf = (position: Pick<VenuePosition, 'symbol' | 'side'>, p: ProtectionView): boolean =>
  p.restsOn === 'engine' &&
  p.status === 'armed' &&
  p.role === 'stop_loss' &&
  p.symbol === position.symbol &&
  p.side === closingSide(position.side);

export function stopsLost({
  positions,
  openOrders,
  protections = [],
  leaving,
}: {
  positions: readonly VenuePosition[];
  openOrders: readonly VenueOrder[];
  protections?: readonly ProtectionView[];
  leaving: ReadonlySet<string>;
}): readonly StopLost[] {
  return positions.flatMap((position) => {
    const size = parseAmount(position.size);
    if (size <= 0n) return [];
    const stops = [
      ...openOrders
        .filter((o) => isStopOf(position, o))
        .map((o) => ({ id: o.venueClientOrderId?.toLowerCase() ?? '', size: parseAmount(o.remaining) })),
      ...protections.filter((p) => isEngineStopOf(position, p)).map((p) => ({ id: p.id.toLowerCase(), size: parseAmount(p.quantity) })),
    ];
    const covered = (some: typeof stops) => {
      const sum = some.reduce((total, stop) => total + stop.size, 0n);
      return sum < size ? sum : size;
    };
    const after = covered(stops.filter((stop) => !leaving.has(stop.id)));
    return after >= covered(stops) ? [] : [{ position, covers: after === 0n ? null : formatAmount(after) }];
  });
}
