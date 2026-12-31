import { randomInt } from 'node:crypto';
import { formatAmount, SCALE, type Amount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type UserVenueFill, type UserVenueMarket } from '@intafaced/venue-contracts';
import type { SpreadOrder } from '@intafaced/contracts/trade-spread-procedures';
import { TradeError } from '../spot/types.js';
import type { VenueAlgoOrder } from './venue-algo-store.js';

export const spreadStopKey = (row: Pick<VenueAlgoOrder, 'id'>) => 'spread-stop:' + row.id;
export const PIECE_MS = 30_000;
export const venueAlgoKey = (row: Pick<VenueAlgoOrder, 'owner' | 'clientKey'>, slice: number) =>
  `venue-algo:${row.owner}:${row.clientKey}:${slice}`;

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
export function spreadProgress(row: VenueAlgoOrder, fills: ReadonlyMap<string, UserVenueFill[]>, pausedByPlatform: boolean): SpreadOrder {
  if (row.spreadBps === undefined) throw new TradeError('Not a spread order.', 'trade.algo_bad_state');
  const childIds = Array.from({ length: Math.min(row.nextSlice + 1, row.plan.length) }, (_, i) =>
    venueClientOrderId(row.venueId, venueAlgoKey(row, i)),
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
    ...(row.stop ? { stop: formatAmount(row.stop.trigger) } : {}),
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
