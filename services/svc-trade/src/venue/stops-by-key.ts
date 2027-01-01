import type { UserVenueOrder, UserVenuePosition, VenueIntent } from '@intafaced/venue-contracts';

type Trigger = NonNullable<UserVenueOrder['trigger']>;
type Stop = UserVenueOrder & { readonly trigger: Trigger };

const idsOf = (order: UserVenueOrder): readonly string[] =>
  [order.venueClientOrderId, order.venueOrderId].flatMap((id) => (id === null ? [] : [id.toLowerCase()]));
/** How far beyond the price that sets it off it may still trade. Too little, and it is set off and closes nothing. */
const roomOf = ({ side, price, trigger }: Stop): bigint => (side === 'sell' ? trigger.price - price : price - trigger.price);
/** Goes off earlier, before the price has come as far. */
const isEarlier = (one: Stop, other: Stop): boolean =>
  other.side === 'sell' ? one.trigger.price > other.trigger.price : one.trigger.price < other.trigger.price;

/** Once it goes off, it closes at least as surely as the other. Rounding to the market's price step may take a hundredth. */
function closesAsSurely(one: Stop, other: Stop): boolean {
  if (one.trigger.source !== other.trigger.source || (one.type !== other.type && one.type !== 'market')) return false;
  const [room, had] = [roomOf(one), roomOf(other)];
  return room >= had || room * other.trigger.price * 100n >= had * one.trigger.price * 99n;
}

/**
 * One of two stops at the same price comes first, always the same one. So no two cancels can each lean on the stop that the other takes off, however close
 * together they are sent.
 */
const comesFirst = (one: Stop, other: Stop): boolean =>
  isEarlier(one, other) || (one.trigger.price === other.trigger.price && (idsOf(one)[0] ?? '') < (idsOf(other)[0] ?? ''));

/** What we call a stop that is put in the place of another one, where the exchange can't move it. */
export const inPlaceOf = (owner: string, id: string): string => `trigger-move:${owner}:${id}:`;

/**
 * Whether this would leave less stop than there is, by what rests and what is open right now. A stop goes only when nothing is left for it to close, or when
 * stops that come before it already close the whole position, or when one was put in its very place for no less. A move is only ever towards the price.
 */
export async function takesStopOff(
  intent: VenueIntent,
  at: {
    readonly owner: string;
    readonly resting: readonly UserVenueOrder[];
    readonly positions: readonly UserVenuePosition[];
    /** The client id that the exchange knows one of our own orders by. */
    readonly idOf: (clientOrderKey: string) => string;
    /** Our own name of an order, by the client id that the exchange knows it by. Null: it isn't ours. */
    readonly keyOf: (venueClientOrderId: string) => Promise<string | null>;
    readonly isSpot: (symbol: string) => Promise<boolean>;
    /** When the timer that runs already goes off. Where nobody can say, the latest time that it may have been set to. Null: none runs. */
    readonly timer: () => Promise<Date | null>;
  },
): Promise<boolean> {
  const stops: Stop[] = [];
  for (const order of at.resting) {
    const { trigger } = order;
    if (trigger?.role !== 'stop_loss') continue;
    // A sale of coins held closes no position, so there it doesn't say reduce-only. On a perpetual that is an entry that waits for its price.
    if (order.reduceOnly || (order.side === 'sell' && (await at.isSpot(order.symbol)))) stops.push({ ...order, trigger });
  }
  if (intent.kind === 'move_trigger') {
    const id = intent.venueClientOrderId.toLowerCase();
    const old = stops.find((one) => idsOf(one).includes(id));
    if (old === undefined) return false;
    const next: Stop = { ...old, price: intent.price, trigger: { ...old.trigger, price: intent.triggerPrice } };
    return old.trigger.trail != null || isEarlier(old, next) || !closesAsSurely(next, old);
  }
  const named =
    intent.kind === 'cancel_order'
      ? new Set([at.idOf(intent.clientOrderKey).toLowerCase()])
      : intent.kind === 'cancel_orders'
        ? new Set(intent.orders.map((one) => one.venueClientOrderId.toLowerCase()))
        : null;
  // The timer of the exchange takes every order with it.
  if (named === null && (intent.kind !== 'schedule_cancel' || intent.time === null)) return false;
  const leaves = (order: UserVenueOrder): boolean => named === null || idsOf(order).some((id) => named.has(id));
  const keys = new Map(
    await Promise.all(stops.map(async (stop) => [stop, stop.venueClientOrderId && (await at.keyOf(stop.venueClientOrderId))] as const)),
  );
  const isInPlaceOf = (one: Stop, other: Stop): boolean => {
    const key = keys.get(one);
    return key != null && idsOf(other).some((id) => key.startsWith(inPlaceOf(at.owner, id)));
  };
  const takesOff = (stop: Stop): boolean => {
    if (!stop.reduceOnly) return true;
    if (stop.waitsForEntry === true) {
      const entry = stop.parentClientOrderId?.toLowerCase();
      const rests = entry === undefined ? null : at.resting.find((one) => idsOf(one).includes(entry));
      return rests === null || (rests !== undefined && !leaves(rests));
    }
    const open = at.positions.find((one) => one.symbol === stop.symbol && (one.side === 'long') === (stop.side === 'sell'));
    if (open === undefined || open.size <= 0n) return false;
    if (stop.trigger.trail != null) return true;
    const before = stops
      .filter((one) => one.symbol === stop.symbol && one.side === stop.side && one.waitsForEntry !== true && !leaves(one))
      .filter((one) => comesFirst(one, stop) && closesAsSurely(one, stop));
    const needed = stop.remaining < open.size ? stop.remaining : open.size;
    if (before.some((one) => isInPlaceOf(one, stop) && one.remaining >= needed)) return false;
    // One that was put in the place of another that still stands is the same stop twice.
    const closes = before
      .filter((one) => !stops.some((other) => other !== one && isInPlaceOf(one, other)))
      .reduce((sum, one) => sum + one.remaining, 0n);
    return closes < open.size;
  };
  if (!stops.some((stop) => leaves(stop) && takesOff(stop))) return false;
  if (intent.kind !== 'schedule_cancel' || intent.time === null) return true;
  // A timer that already runs may always be put off: refused, it would go off and take the stop along.
  const runs = await at.timer();
  return runs === null || Date.parse(intent.time) < runs.getTime();
}
