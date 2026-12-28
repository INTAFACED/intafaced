/** What stands to be lost without a stop, for the form that sets one. */
import { worthBehind } from '../../base/aside.ts';
import { max, neg } from '../../base/dec.ts';
import { stopNoun } from '../../base/stop-words.ts';
import type { Account, Danger, Dec, MarketId, Position, Side } from '../../plug.ts';
import { cash } from './kit.tsx';

interface Open {
  market: MarketId;
  value: Dec | null;
  coin: boolean;
  side?: Side;
}
/**
 * The size of a trade is no loss: with 15,106 dollars of Bitcoin on 2,630 in the account, 2,613 can go. So this says the figure that Home and
 * the dangers say, with how far the price has to go for it. Null: that isn't known.
 */
const loss = (dangers: readonly Danger[] | null | undefined, market: MarketId): string | null => {
  const one = dangers?.find((x) => x.market === market && (x.kind === 'no stop' || x.kind === 'late stop') && x.cost !== null);
  // How far the price has to go for it is the whole condition: "at worst" beside it says nothing more.
  return one?.cost ? `about ${cash(one.cost)}${one.when ? ` ${one.when.replace(/^at worst, /, '')}` : ''}` : null;
};
/** A coin somebody owns has nothing borrowed behind it: all of it can go. */
export function withoutStop(dangers: readonly Danger[] | null | undefined, { market, value, coin, side }: Open): string {
  const guard = stopNoun(coin ? 'coin' : side);
  if (coin) return value ? `Without an ${guard} you can lose all of it: ${cash(value)}.` : `Without an ${guard} you can lose all of it.`;
  const lost = loss(dangers, market);
  return lost
    ? `Without an ${guard} you can lose ${lost}.`
    : `Without an ${guard} only the exchange ends this trade, by force. What that can cost isn’t known right now.`;
}
/** The same after the words "Without one". */
export const withoutOne = (dangers: readonly Danger[] | null | undefined, { market, value, coin }: Open): string => {
  if (coin) return value ? `all of ${cash(value)} can go` : 'all of it can go';
  const lost = loss(dangers, market);
  return lost ? `you can lose ${lost}` : 'what it can cost isn’t known now';
};

/** The least a trade can bring: what stands behind it is all that can go. A cross trade has all the money behind it that its market can use. */
export function mostLost(
  account: Account | null | undefined,
  market: MarketId,
  p?: Pick<Position, 'margin' | 'marginMode'> | null,
): Dec | null {
  if (p?.marginMode === 'isolated') return neg(p.margin);
  const behind = account ? worthBehind(account, market) : null;
  return behind === null ? null : neg(max(behind, '0'));
}
