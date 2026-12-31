import { dec, str } from '../../../data/decimal';
import { moment } from '../../base/moment';
import type { Dec } from '../../plug';
import type { PayNow } from '../../plug/pay';

const roundDown = (x: bigint): bigint => (x / 10n ** 16n) * 10n ** 16n;
export const dollars = (x: Dec): string => {
  const [whole = '0', part = ''] = str(roundDown(dec(x)!)).split('.');
  return `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${part.padEnd(2, '0')}`;
};

/** "Your limit lets $300 go now, and $700 more from 14:05." */
export const limitSays = ({ left, more }: NonNullable<PayNow['today']>, at = Date.now()): string => {
  const next = more && `${dollars(more.amount)}${left === '0' ? '' : ' more'} from ${moment(more.from, at)}`;
  return left === '0'
    ? `Your limit lets nothing more go now.${next ? ` It lets ${next}.` : ''}`
    : `Your limit lets ${dollars(left)} go now${next ? `, and ${next}` : ''}.`;
};
/** The same words wherever they are about to pay: in Pay, and to an address in Money. */
export const OFF = 'You stopped payments from your wallet. Nothing was sent. “What can leave” turns them on again.';
