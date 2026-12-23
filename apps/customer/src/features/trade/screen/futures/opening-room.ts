import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueOpeningRoom, VenuePosition } from '../../venue-api';
import { amountOrNull } from './ticket-size';

const LEVERAGE_ONE = 10_000n;

export interface RoomFor {
  readonly room: VenueOpeningRoom;
  readonly side: 'buy' | 'sell';
  /** The leverage the ticket asks for, signed or not. */
  readonly leverageBps: number;
  readonly held: Pick<VenuePosition, 'side' | 'size'> | undefined;
}

/**
 * External: the exchange counts a market order at the mark, and a resting one at its own limit price when that takes less for a
 * buy or more for a sell. It counts no fee: they come out of the same money while the order fills (measured on its test network,
 * 23 Dec 2026).
 */
export interface OrderInRoom {
  readonly type: 'limit' | 'market';
  readonly price: string | null;
  /** An order that waits for its trigger is counted once it fires, so at its own price. */
  readonly waits: boolean;
}

function countedAt({ room, side }: RoomFor, order: OrderInRoom): bigint | null {
  const mark = parseAmount(room.markPrice);
  if (order.type === 'market' && !order.waits) return mark;
  const price = amountOrNull(order.price);
  if (price === null || price <= 0n || order.waits) return price;
  return side === 'buy' ? (price < mark ? price : mark) : price > mark ? price : mark;
}

/** The margin an order of this side may take. A leverage that isn't signed yet also changes what the position held in this market takes. */
export function roomMargin({ room, side, leverageBps, held }: RoomFor): string {
  const stated = parseAmount(room[side].margin);
  if (leverageBps === room.leverageBps || held === undefined) return room[side].margin;
  const value = parseAmount(held.size) * parseAmount(room.markPrice) * LEVERAGE_ONE;
  const one = parseAmount('1');
  const change = value / (one * BigInt(leverageBps)) - value / (one * BigInt(room.leverageBps));
  const adds = (held.side === 'long') === (side === 'buy');
  const margin = adds ? stated - change : stated + change;
  return formatAmount(margin > 0n ? margin : 0n);
}

/** The largest order the exchange takes from this side now, in whole lots. */
export function roomSize(of: RoomFor, order: OrderInRoom, lot: string): string | null {
  const step = amountOrNull(lot);
  if (step === null || step <= 0n) return null;
  const wholeLots = (size: bigint) => formatAmount((size / step) * step);
  if (order.type === 'market' && !order.waits && of.leverageBps === of.room.leverageBps)
    return wholeLots(parseAmount(of.room[of.side].size));
  const at = countedAt(of, order);
  if (at === null || at <= 0n) return null;
  return wholeLots((parseAmount(roomMargin(of)) * BigInt(of.leverageBps) * parseAmount('1')) / (at * LEVERAGE_ONE));
}

/** The margin the exchange takes for these orders, all of one side. */
export function roomTaken(of: RoomFor, orders: readonly (OrderInRoom & { readonly size: string })[]): string | null {
  let taken = 0n;
  for (const order of orders) {
    const size = amountOrNull(order.size);
    const at = countedAt(of, order);
    if (size === null || at === null) return null;
    const over = parseAmount('1') * BigInt(of.leverageBps);
    taken += (size * at * LEVERAGE_ONE + over - 1n) / over;
  }
  return formatAmount(taken);
}
