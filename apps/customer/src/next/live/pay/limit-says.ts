import type { Ward } from '@intafaced/money-contract/schemas';
import { noBetter, usd } from '../../base/cents.ts';
import { dec } from '../../../data/decimal';
import { cmp } from '../../base/dec.ts';
import { fromWhen, theRest } from '../../base/from-when';
import { raiseSays } from '../../base/raise.ts';
import { unsentSays } from '../../base/unsent.ts';
import type { Dec } from '../../plug';
import type { PayNow, Raise } from '../../plug/pay';

export const dollars = (x: Dec): string => usd(noBetter(x));

type Today = NonNullable<PayNow['today']>;
/** What fits again and when, as the pages read it. */
export function freesOf(all: Ward['frees']): Pick<Today, 'more' | 'later'> {
  const [more = null, ...later] = all.map(({ from, amount }) => ({ from: Date.parse(from), amount }));
  return { more, ...(later.length ? { later } : {}) };
}
/** The raise that waits, as the pages read it. */
const waitsOf = (next: Ward['next']): Raise['waits'] => next && { day: next.day, from: Date.parse(next.from) };
export const raiseOf = (raise: { to: Dec; next: Ward['next'] } | undefined): Pick<Today, 'raise'> =>
  raise ? { raise: { to: raise.to, waits: waitsOf(raise.next) } } : {};
/** The same out of everything that is known of their limit. Nobody can raise it where the app lets nobody above what everybody has. */
const raiseIn = ({ day, start, most, next }: Ward): Raise | undefined =>
  day !== null && start && most !== null && cmp(start, most) < 0 && cmp(day, most) < 0 ? { to: most, waits: waitsOf(next) } : undefined;
/** "Your limit lets $300 go now, and $20 more from 14:05. By 4 Jan, 16:54 it is $1,000.", and why, where that is days away. */
export const limitSays = ({ left, more, later = [], unsent }: Today, at = Date.now()): string => {
  const next = more && `${dollars(more.amount)}${left === '0' ? '' : ' more'} ${fromWhen(more.from, at)}`,
    rest = more ? theRest([more, ...later], null, dollars, at, left) : '';
  return (
    (left === '0'
      ? `Your limit lets nothing more go now.${next ? ` It lets ${next}.${rest}` : ''}`
      : `Your limit lets ${dollars(left)} go now${next ? `, and ${next}.${rest}` : '.'}`) + unsentSays(unsent, at)
  );
};
/** The same words wherever they are about to pay: in Pay, and to an address in Money. */
export const OFF = 'You stopped payments from your wallet. Nothing was sent. “What can leave” turns them on again.';
/** Why so much can't leave now. `much` null: no limit counts it. Null: nothing speaks against it. */
export function wardSays(ward: Ward, much: Dec | null, at?: number): string | null {
  const { offSince, left, frees } = ward;
  if (offSince !== null) return OFF;
  const [asks, may] = [much === null ? null : dec(much), left === null ? null : dec(left)];
  if (asks === null || may === null || left === null || asks <= may) return null;
  return limitSays({ left, ...freesOf(frees) }, at) + raiseSays(raiseIn(ward), much, at);
}
