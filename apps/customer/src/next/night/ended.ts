/** Which trades ended a position, and what ended it. */
import type { PublicFill, PublicOrder } from '@intafaced/account-reader';
import { outright } from './facts';
import type { Ended } from './ring';
import { sum } from './sums';

/** Orders that stood as a stop or a target, by their number: what they closed, the stop or the target closed. */
export type Stood = Map<string, 'stop' | 'target'>;
export function remember(stood: Stood, orders: readonly PublicOrder[]): void {
  for (const { id, kind, trigger } of orders) if (trigger !== null && (kind === 'stop' || kind === 'target')) stood.set(id, kind);
}

/** The oldest first. One order is many trades, and its result is all of them. */
export function endedBy(fills: readonly PublicFill[], stood: ReadonlyMap<string, 'stop' | 'target'>): Ended[] {
  const told = new Set<string>();
  return [...fills]
    .sort((a, b) => a.atMs - b.atMs)
    .flatMap(({ id, orderId, coin, side, size, before, forced, atMs }): Ended[] => {
      if (outright(coin) || before === 0n) return [];
      const after = side === 'buy' ? before + size : before - size;
      const over = after === 0n || after > 0n !== before > 0n;
      // Of a large position the exchange closes a fifth first. The rest stays open, and still that is a forced close.
      if (forced ? told.has(orderId) : !over) return [];
      if (forced) told.add(orderId);
      const all = fills.filter((x) => x.orderId === orderId && x.coin === coin);
      const result = sum(all.map((x) => x.result - x.fee));
      return [{ id, market: coin, at: atMs, result, by: forced ? 'force' : (stood.get(orderId) ?? 'hand') }];
    });
}
