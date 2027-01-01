import type { Ward } from '@intafaced/money-contract/schemas';
import { noBetter, usd } from '../../base/cents.ts';
import { dec } from '../../../data/decimal';
import { fromWhen, theRest } from '../../base/from-when';
import type { Dec } from '../../plug';
import type { PayNow } from '../../plug/pay';

export const dollars = (x: Dec): string => usd(noBetter(x));

type Today = NonNullable<PayNow['today']>;
/** What fits again and when, as the pages read it. */
export function freesOf(all: Ward['frees']): Pick<Today, 'more' | 'later'> {
  const [more = null, ...later] = all.map(({ from, amount }) => ({ from: Date.parse(from), amount }));
  return { more, ...(later.length ? { later } : {}) };
}
/** "Your limit lets $300 go now, and $20 more from 14:05. By 4 Jan, 16:54 it is $1,000.", and why, where that is days away. */
export const limitSays = ({ left, more, later = [] }: Today, at = Date.now()): string => {
  const next = more && `${dollars(more.amount)}${left === '0' ? '' : ' more'} ${fromWhen(more.from, at)}`,
    rest = more ? theRest([more, ...later], null, dollars, at, left) : '';
  return left === '0'
    ? `Your limit lets nothing more go now.${next ? ` It lets ${next}.${rest}` : ''}`
    : `Your limit lets ${dollars(left)} go now${next ? `, and ${next}.${rest}` : '.'}`;
};
/** The same words wherever they are about to pay: in Pay, and to an address in Money. */
export const OFF = 'You stopped payments from your wallet. Nothing was sent. “What can leave” turns them on again.';
/** Why so much can't leave now. `much` null: no limit counts it. Null: nothing speaks against it. */
export function wardSays({ offSince, left, frees }: Ward, much: Dec | null, at?: number): string | null {
  if (offSince !== null) return OFF;
  const [asks, may] = [much === null ? null : dec(much), left === null ? null : dec(left)];
  if (asks === null || may === null || left === null || asks <= may) return null;
  return limitSays({ left, ...freesOf(frees) }, at);
}
