/** What an order from somebody's own wallet is called. It stands apart from the rest that is said of one (`words.ts`), because the first picture needs only the name and whether the order is waiting normally. */
import { cmp, plain } from '../../base/dec.ts';
import { eachAt, usd } from '../../base/cents.ts';
import type { Dec } from '../../plug.ts';
import type { Every, Sum, WalletOrder } from '../../plug/from-wallet.ts';
import { exact } from '../columns/cents.ts';
import { many } from '../columns/figure.ts';

export const EVERY: Record<Every, string> = { day: 'every day', week: 'every week', month: 'every 30 days' };
export const sum = (x: Sum): string => (x.asset === 'USDC' ? exact(x.amount) : `${many(x.amount, 8)} ${x.asset}`);
/** 50 stands as $50 where it is said in a sentence or on a button, $50.50 stays. */
export const short = (x: Sum): string => sum(x).replace(/\.00$/, '');
/** Dollars for one: with cents, and with all of its digits where one is worth less than a dollar. */
export const priceWords = (x: Dec): string => (cmp(x, '1') < 0 ? `$${plain(eachAt(x))}` : usd(eachAt(x), { bare: true }));
export const what = (side: 'buy' | 'sell', coin: string, gives: string): string =>
  side === 'buy' ? `Buy ${coin} for ${gives}` : `Sell ${gives}`;
/** `bare`: its price stands beside it already. */
export function nameOf(x: WalletOrder, bare = false): string {
  const does = what(x.side, x.coin, short(x.times ? { ...x.gives, amount: x.times.gives } : x.gives));
  if (x.times) return `${does}, ${x.times.all} times`;
  if (!x.price) return does;
  if (bare) return x.do === 'stop' ? `${does} if it falls` : does;
  return x.do === 'stop' ? `${does} if it falls to ${priceWords(x.price)}` : `${does} at ${priceWords(x.price)}`;
}
/** On Home, over its name: what they would otherwise count on. */
export const failsWords = (x: WalletOrder): string =>
  x.do === 'stop'
    ? `Your ${x.coin} stop sells nothing now`
    : x.times
      ? `Your next ${x.coin} buy would be skipped`
      : `Your ${x.coin} order can’t fill right now`;
/** It stands for them as it should, and nothing has to be looked at. */
export const waitsWell = (x: WalletOrder): boolean => !x.stuck && ['waits', 'runs', 'getting ready'].includes(x.state);
