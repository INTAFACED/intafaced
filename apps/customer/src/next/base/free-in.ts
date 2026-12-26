import type { Account, Dec, Market, MarketId, Setting } from '../plug';
import { max, sign, sub } from './dec';

type Free = Pick<Account, 'free' | 'freeIsolated' | 'freeOn' | 'heldAt'>;
export type Spendable = Free & Partial<Pick<Account, 'forCoins' | 'withdrawable' | 'unread'>>;
type Mode = Setting['marginMode'];

/**
 * What a new trade in this market may use. The exchange lets some use less of the same account: one with margin of its own, one in a list of
 * markets beside its own ("xyz:TSLA-PERP"), and one where own orders already wait against an open trade. Null: it isn't known, also while the
 * first two differ and nobody knows which margin the trade gets.
 */
export function freeIn(now: Free, market: MarketId, mode: Mode | null | undefined): Dec | null {
  const free = beforeOwnOrders(now, market, mode);
  const here = now.heldAt?.find((one) => one.symbol === market);
  if (!here || free === null) return free;
  // Where nothing is free the exchange no longer says how much is held back too much.
  if (here.heldMore === null || (sign(free) === 0 && sign(here.heldMore) < 0)) return null;
  return max(sub(free, here.heldMore), '0');
}

function beforeOwnOrders(now: Free, market: MarketId, mode: Mode | null | undefined): Dec | null {
  const list = /^([^:]+):/.exec(market)?.[1];
  if (list && now.freeOn) return now.freeOn.find((one) => one.dex === list)?.free ?? null;
  if (now.freeIsolated === undefined || mode === 'cross') return now.free;
  return mode === 'isolated' ? now.freeIsolated : null;
}

/** The margin a new trade in this market gets: that of the open one, the only one there is, or what is set. */
export const modeIn = (market: Pick<Market, 'isolatedOnly'> | null | undefined, open: Mode | undefined, set: Mode | null | undefined) =>
  open ?? (market?.isolatedOnly ? 'isolated' : set);

/**
 * What can buy a coin. Where the exchange keeps the dollars for coins apart from those behind futures, only they can. On one balance it is what
 * may leave: what is kept back for open trades buys no coin.
 */
export function buysWith(a: Spendable | null | undefined): Dec | null {
  if (!a) return null;
  if (a.forCoins) return a.forCoins.free;
  if (!a.freeOn) return a.free;
  return a.unread?.includes('withdrawable') ? null : (a.withdrawable ?? null);
}
