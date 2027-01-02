import { randomInt } from 'node:crypto';
import { formatAmount, SCALE, type Amount } from '@intafaced/ledger-client/money';
import {
  entryKeyOf,
  exitKeyBesideEntry,
  PRACTICE_VENUE_ID,
  takesExitsWithEntry,
  venueClientOrderId,
  type UserVenueDescriptor,
  type UserVenueFill,
  type UserVenueMarket,
} from '@intafaced/venue-contracts';
import type { SpreadOrder } from '@intafaced/contracts/trade-spread-procedures';
import { TradeError } from '../spot/types.js';
import type { VenueAlgoOrder } from './venue-algo-store.js';

export const spreadStopKey = (row: Pick<VenueAlgoOrder, 'id'>) => 'spread-stop:' + row.id;
export const PIECE_MS = 30_000;
const ALGO_KEY = 'venue-algo:';
export const venueAlgoKey = (row: Pick<VenueAlgoOrder, 'owner' | 'clientKey'>, slice: number) =>
  `${ALGO_KEY}${row.owner}:${row.clientKey}:${slice}`;
/** Sent by our own engine for such an order: no close of somebody else that would end it. */
export const isOfAnAlgo = (key: string): boolean => key.startsWith(ALGO_KEY);

/**
 * Our engine works a large order off here. The practice exchange keeps one stop for all of it. Elsewhere each piece leaves together with a stop of its own,
 * which the exchange holds: nothing that filled depends on us.
 */
export const takesSpreads = (venue: UserVenueDescriptor): boolean => venue.practice === true || takesExitsWithEntry(venue);

/** Which exchange it is at, and whether it has a stop at all. */
type ItsStop = Pick<VenueAlgoOrder, 'venueId'> & { readonly stop?: unknown };
export const bringsItsStop = (row: ItsStop): boolean => row.stop !== undefined && row.venueId !== PRACTICE_VENUE_ID;
/** A piece that leaves with its own stop, the two orders of one signed action, and what may have to follow it. */
export const pieceKeys = (row: Pick<VenueAlgoOrder, 'owner' | 'clientKey'>, slice: number) => {
  const piece = venueAlgoKey(row, slice);
  const entry = entryKeyOf(piece);
  const stop = exitKeyBesideEntry(entry, 'stop_loss');
  if (stop === null) throw new TypeError('An entry always has a name for its stop.');
  const closed = `${piece}:closed-again`;
  return { entry, stop, closed: (n: number) => (n === 1 ? closed : `${closed}:${n}`) };
};
/** The name the exchange gives the fills of a piece. */
export const pieceFillKey = (row: Pick<VenueAlgoOrder, 'owner' | 'clientKey'> & ItsStop, slice: number): string =>
  bringsItsStop(row) ? pieceKeys(row, slice).entry : venueAlgoKey(row, slice);

export const sharedStopId = (row: VenueAlgoOrder) => venueClientOrderId(row.venueId, spreadStopKey(row));

/** Newest first. Only the engine's positive evidence of an empty piece lets us pass over it. */
export function* pieceStops(row: VenueAlgoOrder, empty: ReadonlySet<string>) {
  for (let slice = row.nextSlice - 1; slice >= 0; slice -= 1) {
    const keys = pieceKeys(row, slice);
    const id = venueClientOrderId(row.venueId, keys.entry);
    if (!empty.has(id)) yield { slice, id, stopId: venueClientOrderId(row.venueId, keys.stop) };
  }
}

/** Reuse the account fill read. An absent fill can be a late report, never evidence for choosing an older stop. */
function monitoredStopId(
  row: VenueAlgoOrder,
  fills: ReadonlyMap<string, UserVenueFill[]>,
  empty: ReadonlySet<string>,
  nextId: string | undefined,
) {
  if (!row.stop || (row.status !== 'active' && row.status !== 'sending')) return null;
  if (!bringsItsStop(row) && row.nextSlice > 0) return sharedStopId(row);
  // The fill read can already include a piece the stored schedule hasn't acknowledged.
  if (row.status === 'sending' || (nextId && fills.has(nextId))) return undefined;
  const newest = pieceStops(row, empty).next().value;
  if (!newest) return null;
  const filled = fills.get(newest.id)?.some((fill) => fill.amount > 0n && fill.symbol === row.symbol && fill.side === row.side);
  return filled ? newest.stopId : undefined;
}

/** Divide whole lots. Vary neighbouring pieces in pairs, without changing their total or crossing the minimum. Persist this plan once. */
export function spreadPlan(market: UserVenueMarket, total: Amount, { minutes, vary }: { minutes: number; vary: boolean }) {
  const lot = market.lotSize;
  const price = market.mark.known ? market.mark.value : null;
  if (!price || price <= 0n || lot <= 0n || market.minOrderNotional === null)
    throw new TradeError('The minimum size is unknown.', 'trade.algo_mark_missing');
  const count = minutes * 2;
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 180 || total % lot !== 0n)
    throw new TradeError('Choose whole lots over 5 to 180 minutes.', 'trade.algo_invalid_schedule');
  const unit = lot * price;
  const least = (market.minOrderNotional * SCALE + unit - 1n) / unit || 1n;
  const lots = total / lot;
  const each = lots / BigInt(count);
  if (each < least) throw new TradeError('Each piece must meet the minimum order size.', 'trade.algo_invalid_qty');
  const through = (i: number) => (lots * BigInt(i)) / BigInt(count);
  const plan = Array.from({ length: count }, (_, i) => (through(i + 1) - through(i)) * lot);
  if (vary) {
    const room = each - least < each / 5n ? each - least : each / 5n;
    for (let i = 1; i < count; i += 2) {
      const shift = ((room * BigInt(randomInt(-1000, 1001))) / 1000n) * lot;
      plan[i - 1] = (through(i) - through(i - 1)) * lot + shift;
      plan[i] = (through(i + 1) - through(i)) * lot - shift;
    }
  }
  return plan;
}

/** Attribute only actual venue fills. One read covers the whole account, including a piece still awaiting its acknowledgement. */
export function spreadProgress(
  row: VenueAlgoOrder,
  fills: ReadonlyMap<string, UserVenueFill[]>,
  pausedByPlatform: boolean,
  empty: ReadonlySet<string>,
): SpreadOrder {
  if (row.spreadBps === undefined) throw new TradeError('Not a spread order.', 'trade.algo_bad_state');
  const childIds = Array.from({ length: Math.min(row.nextSlice + 1, row.plan.length) }, (_, i) =>
    venueClientOrderId(row.venueId, pieceFillKey(row, i)),
  );
  let filled = 0n;
  let cost = 0n;
  const fillIds: string[] = [];
  for (const id of childIds)
    for (const fill of fills.get(id) ?? []) {
      filled += fill.amount;
      cost += fill.amount * fill.price;
      fillIds.push(fill.fillId);
    }
  const active = row.status === 'active' || row.status === 'sending';
  const remaining = row.plan.length - row.nextSlice;
  const endsAt =
    active && !row.paused && !pausedByPlatform
      ? new Date(row.updatedAt.getTime() + (remaining - (row.nextSlice === 0 || row.status === 'sending' ? 1 : 0)) * PIECE_MS).toISOString()
      : null;
  return {
    owner: row.owner,
    clientAlgoId: row.clientKey,
    id: row.id,
    symbol: row.symbol,
    side: row.side,
    totalQty: formatAmount(row.totalQty),
    ...(row.stop
      ? { stop: formatAmount(row.stop.trigger), monitoredStopId: monitoredStopId(row, fills, empty, childIds[row.nextSlice]) }
      : {}),
    ...(row.failure === 'stop-ended' ? { stopEnded: true } : {}),
    ...(!active && row.status !== 'cancelling' ? { endedAt: row.updatedAt.toISOString() } : {}),
    minutes: row.durationMs / 60_000,
    vary: row.varySize ?? false,
    slipBps: row.spreadBps,
    pieces: row.plan.length,
    sent: row.nextSlice,
    status: row.status,
    paused: row.paused ?? false,
    pausedByPlatform,
    createdAt: row.createdAt.toISOString(),
    endsAt,
    filled: formatAmount(filled),
    average: filled === 0n ? null : formatAmount(cost / filled),
    fillIds,
    childIds,
  };
}
