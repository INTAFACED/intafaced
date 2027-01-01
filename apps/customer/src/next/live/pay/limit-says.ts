import type { Ward } from '@intafaced/money-contract/schemas';
import { noBetter, usd } from '../../base/cents.ts';
import { dec } from '../../../data/decimal';
import { fromWhen, whySoLong } from '../../base/from-when';
import type { Dec } from '../../plug';
import type { PayNow } from '../../plug/pay';

export const dollars = (x: Dec): string => usd(noBetter(x));

/** "Your limit lets $300 go now, and $700 more from 14:05.", and why, where that is days away. */
export const limitSays = ({ left, more }: NonNullable<PayNow['today']>, at = Date.now()): string => {
  const next = more && `${dollars(more.amount)}${left === '0' ? '' : ' more'} ${fromWhen(more.from, at)}`,
    why = more ? whySoLong(more.from, at) : '';
  return left === '0'
    ? `Your limit lets nothing more go now.${next ? ` It lets ${next}.${why}` : ''}`
    : `Your limit lets ${dollars(left)} go now${next ? `, and ${next}.${why}` : '.'}`;
};
/** The same words wherever they are about to pay: in Pay, and to an address in Money. */
export const OFF = 'You stopped payments from your wallet. Nothing was sent. “What can leave” turns them on again.';
/** Why so much can't leave now. `much` null: no limit counts it. Null: nothing speaks against it. */
export function wardSays({ offSince, left, frees: [first] }: Ward, much: Dec | null, at?: number): string | null {
  if (offSince !== null) return OFF;
  const [asks, may] = [much === null ? null : dec(much), left === null ? null : dec(left)];
  if (asks === null || may === null || left === null || asks <= may) return null;
  return limitSays({ left, more: first ? { from: Date.parse(first.from), amount: first.amount } : null }, at);
}
