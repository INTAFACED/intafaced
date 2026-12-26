import type { Account, Dec, Market, MarketId, Setting } from '../plug';

type Free = Pick<Account, 'free' | 'freeIsolated' | 'freeOn'>;
export type Spendable = Free & Partial<Pick<Account, 'forCoins' | 'withdrawable' | 'unread'>>;
type Mode = Setting['marginMode'];

/**
 * What a new trade in this market may use. The exchange lets some use less of the same account: one with margin of its own, and one in a list
 * of markets beside its own ("xyz:TSLA-PERP"). Null: it isn't known, also while the two differ and nobody knows which margin the trade gets.
 */
export function freeIn(now: Free, market: MarketId, mode: Mode | null | undefined): Dec | null {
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
