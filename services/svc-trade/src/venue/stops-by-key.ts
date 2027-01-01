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

/**
 * Whether this would leave less stop than there is, by what rests and what is open right now. A stop goes only when nothing is left for it to close, or when
 * stops that come before it already close the whole position. A move is only ever towards the price.
 */
export async function takesStopOff(
  intent: VenueIntent,
  at: {
    readonly resting: readonly UserVenueOrder[];
    readonly positions: readonly UserVenuePosition[];
    /** The client id that the exchange knows one of our own orders by. */
    readonly idOf: (clientOrderKey: string) => string;
    readonly isSpot: (symbol: string) => Promise<boolean>;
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
    const closes = stops
      .filter((one) => one.symbol === stop.symbol && one.side === stop.side && one.waitsForEntry !== true && !leaves(one))
      .filter((one) => comesFirst(one, stop) && closesAsSurely(one, stop))
      .reduce((sum, one) => sum + one.remaining, 0n);
    return closes < open.size;
  };
  return stops.some((stop) => leaves(stop) && takesOff(stop));
}
