/** What stands to be lost without a stop, for the form that sets one. */
import { behindEach, inDollars, worthBehind } from '../../base/aside.ts';
import { max, neg, sign } from '../../base/dec.ts';
import { stopNoun } from '../../base/stop-words.ts';
import { ownBehind } from '../../base/worst-day.ts';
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
  if (coin) return value ? `Without a ${guard} you can lose all of it: ${cash(value)}.` : `Without a ${guard} you can lose all of it.`;
  const lost = loss(dangers, market);
  return lost
    ? `Without a ${guard} you can lose ${lost}.`
    : `Without a ${guard} only the exchange ends this trade, by force. What that can cost isn’t known right now.`;
}
/** The same after the words "Without one". */
export const withoutOne = (dangers: readonly Danger[] | null | undefined, { market, value, coin }: Open): string => {
  if (coin) return value ? `all of ${cash(value)} can go` : 'all of it can go';
  const lost = loss(dangers, market);
  return lost ? `you can lose ${lost}` : 'what it can cost isn’t known now';
};

/**
 * The least a trade in this market can bring from now on: what stands behind it is all that can go. That is the one in `open`, or a new one where `open`
 * names none there. An isolated trade has its own money, every other one what the isolated trades leave of the money that its market can use. Null: that isn't known.
 */
export function mostLost(account: Account | null | undefined, market: MarketId, open: readonly Position[] | null | undefined): Dec | null {
  const held = open?.find((one) => one.market === market);
  if (held?.marginMode === 'isolated') {
    const own = ownBehind(held);
    const dollars = own && inDollars(held, own, account ?? null);
    return dollars && neg(max(dollars, '0'));
  }
  const all = [...(open ?? []), { market, marginMode: 'cross', margin: '0', profit: '0' } as const];
  const shared = account ? (behindEach(account, all)[market] ?? null) : null;
  // Nothing left for the others means that the figures don't fit together. What is certain then: no more can go than there is.
  return shared && neg(sign(shared) > 0 ? shared : max(worthBehind(account!, market) ?? '0', '0'));
}
