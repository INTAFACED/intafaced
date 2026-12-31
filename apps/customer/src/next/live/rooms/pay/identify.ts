import { isAddress } from '../../../../features/protocol/wallet/address.ts';
import { bankAccount, testCounter } from '@intafaced/rail-kit';
import type { PayTarget } from '../../../plug/rooms/pay.ts';

export const counter = testCounter('stand-in');

/** A name is a search term. Only the selected recipient on the next screen can be paid.
 * Links are parsed locally without loading a page or passing fragments to the service. */
export function identify(raw: string, origin: string): PayTarget {
  const unknown: PayTarget = {
    kind: 'unknown',
    value: '',
    why: 'We couldn’t read one clear recipient. Check the details or ask for another code.',
  };
  if (raw.length > 2048 || /\p{C}/u.test(raw)) return unknown;
  const value = raw.trim();
  const checkout = origin + '/pay/';
  if (value.startsWith(checkout)) {
    const code = value.slice(checkout.length);
    return /^[A-Za-z0-9_-]{12,40}$/.test(code) ? { kind: 'checkout', value: code } : unknown;
  }
  const path = origin + '/my/pay/bill/';
  if (value.startsWith(path)) {
    const id = value.slice(path.length).toLowerCase();
    return /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/.test(id) ? { kind: 'bill', value: id } : unknown;
  }
  const account = bankAccount(value);
  if (account) return { kind: 'bank', account, value: '' };
  if (/^(?:DE|GB|UK|US|ID)[: -]*\d/i.test(value)) return unknown;
  const shop = counter.inspect(value);
  if (shop) return { kind: 'shop', value: '', shop };
  if (/^0x/i.test(value))
    return isAddress(value) && !/^0x0{36}(?:0000|dead)$/i.test(value)
      ? { kind: 'address', value }
      : { ...unknown, why: 'Check the wallet address and its capital letters.' };
  if (!/^@?[A-Za-z][A-Za-z0-9 _'-]{0,47}$/.test(value)) return unknown;
  return { kind: 'person', value };
}
