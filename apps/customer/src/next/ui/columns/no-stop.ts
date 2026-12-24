/** What stands to be lost without a stop, for the form that sets one. */
import { max, neg } from '../../base/dec.ts';
import type { Account, Danger, Dec, MarketId, Position } from '../../plug.ts';
import { cash } from './kit.tsx';

/**
 * The size of a trade is no loss: with 15,106 dollars of Bitcoin on 2,630 in the account, 2,613 can go. So this says the figure that Home and
 * the dangers say, with how far the price has to go for it. A coin somebody owns has nothing borrowed behind it: all of it can go.
 */
export function withoutStop(
  dangers: readonly Danger[] | null | undefined,
  { market, value, coin }: { market: MarketId; value: Dec | null; coin: boolean },
): string {
  if (coin) return value ? `Without a stop you can lose all of it: ${cash(value)}.` : 'Without a stop you can lose all of it.';
  const one = dangers?.find((x) => x.market === market && (x.kind === 'no stop' || x.kind === 'late stop') && x.cost !== null);
  return one?.cost
    ? `Without a stop you lose about ${cash(one.cost)}${one.when ? ` ${one.when}` : ''}.`
    : 'Without a stop only the exchange ends this trade, by force. What that can cost isn’t known right now.';
}

/** The least a trade can bring: what stands behind it is all that can go. A cross trade has the whole account behind it. */
export const mostLost = (account: Account | null | undefined, p?: Pick<Position, 'margin' | 'marginMode'> | null): Dec | null =>
  p?.marginMode === 'isolated' ? neg(p.margin) : account && !account.unread?.includes('equity') ? neg(max(account.equity, '0')) : null;
