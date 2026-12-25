import { formatAmount, parseAmount } from '../../../../shared/money';
import type { ProtectionView, VenueOrder, VenuePosition } from '../../venue-api';
import { guardsNow, lateStop, samePrice } from './exit-figures';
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

/** Whether a stop at this price is still judged as it was when it was reviewed: the liquidation can pass it meanwhile. */
export const sameJudgement = (was: VenuePosition | null, now: VenuePosition | null, stop: string | null): boolean =>
  was === null || now === null || lateStop(was, stop) === lateStop(now, stop);

export const isStopOf = (position: Pick<VenuePosition, 'symbol' | 'side'>, o: VenueOrder): boolean =>
  o.symbol === position.symbol && o.reduceOnly && o.side === closingSide(position.side) && o.trigger?.role === 'stop_loss' && guardsNow(o);

export const isEngineStopOf = (position: Pick<VenuePosition, 'symbol' | 'side'>, p: ProtectionView): boolean =>
  p.restsOn === 'engine' &&
  p.status === 'armed' &&
  p.role === 'stop_loss' &&
  p.symbol === position.symbol &&
  p.side === closingSide(position.side);

const idOf = ({ venueClientOrderId }: Pick<VenueOrder, 'venueClientOrderId'>) => venueClientOrderId?.toLowerCase() ?? '';

export interface StopsResting {
  /** Those we can cancel. */
  readonly ours: readonly ProtectionView[];
  /** Those that were placed somewhere else. */
  readonly elsewhere: readonly StopElsewhere[];
}

export interface StopElsewhere {
  readonly price: string;
  /** Our service takes no second one for the whole position beside it. */
  readonly whole: boolean;
  /** The liquidation comes before it, so it closes nothing. */
  readonly late: boolean;
}

/** Whether a stop we can't cancel keeps a new one away. `beside`: the new one is no move, and may stand next to those for a part. */
export const inTheWay = ({ whole, late }: StopElsewhere, beside = false): boolean => whole || !(late || beside);

/** The stops that rest on a position now. */
export function stopsResting(position: VenuePosition, orders: readonly VenueOrder[], protections: readonly ProtectionView[]): StopsResting {
  const known = new Map(protections.filter((p) => p.actionKey && p.venueClientOrderId).map((p) => [idOf(p), p]));
  const resting = orders.filter((o) => isStopOf(position, o)).map((o) => ({ o, p: known.get(idOf(o)) }));
  // The exchange writes a stop on the whole position, whatever its size becomes, with size 0.
  const sizeOf = ({ remaining }: VenueOrder) => (parseAmount(remaining) > 0n ? remaining : position.size);
  return {
    ours: [
      ...resting.flatMap(({ o, p }) => (p ? [{ ...p, quantity: sizeOf(o), triggerPrice: o.trigger!.price }] : [])),
      ...protections.filter((p) => isEngineStopOf(position, p)),
    ],
    elsewhere: resting.flatMap(({ o, p }): StopElsewhere[] => {
      const { price } = o.trigger!;
      const whole = parseAmount(o.remaining) >= parseAmount(position.size);
      return p ? [] : [{ price, whole, late: lateStop(position, price) }];
    }),
  };
}

interface Cover {
  readonly openOrders: readonly VenueOrder[];
  readonly protections?: readonly ProtectionView[];
  readonly leaving: ReadonlySet<string>;
}

function coverOf(position: VenuePosition, { openOrders, protections = [], leaving }: Cover) {
  const size = parseAmount(position.size);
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
  return { size, before: covered(stops), after: covered(stops.filter((stop) => !leaving.has(stop.id))) };
}

export const stopLeft = (position: VenuePosition, cover: Cover): { readonly covers: string | null; readonly whole: boolean } => {
  const { size, after } = coverOf(position, cover);
  return { covers: after === 0n ? null : formatAmount(after), whole: after === size };
};

export function stopsLost({ positions, ...cover }: Cover & { readonly positions: readonly VenuePosition[] }): readonly StopLost[] {
  return positions.flatMap((position) => {
    const { size, before, after } = coverOf(position, cover);
    return size <= 0n || after >= before ? [] : [{ position, covers: after === 0n ? null : formatAmount(after) }];
  });
}
