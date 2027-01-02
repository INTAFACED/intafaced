import { isAddress } from '../../../../features/protocol/wallet/address.ts';
import { bankAccount, looksLikeCode, readCode, testCounter, type Unread } from '@intafaced/rail-kit';
import { rememberLink } from '../../../get-paid/whose.ts';
import type { PayTarget } from '../../../plug/rooms/pay.ts';

export const counter = testCounter('stand-in');

/** Why a shop's code isn't shown, for the one who holds the phone. */
const UNREAD: Readonly<Record<Unread, string>> = {
  damaged: 'This code is damaged or incomplete. Scan it again or ask for a new code.',
  'unknown system': 'We can’t read this payment system yet.',
  'two accounts': 'This code names more than one account. Ask for a new code.',
  'other country': 'This code’s currency and country don’t match its payment system. Ask for a new code.',
  'no account': 'This code doesn’t say clearly who gets paid. Ask for a new code.',
  'asks online': 'This code keeps its price online, and we can’t check it. Ask for a code with the price in it.',
  amount: 'The amount in this code can’t be paid. Ask for a new code.',
  'no amount': 'This code is for one bill but has no amount. Ask for a new code.',
  charge: 'What this shop adds to its bill isn’t clear. Ask for a new code.',
  over: 'This code has expired. Ask for a new code.',
  'not understood': 'We can’t read this code for certain. Ask for a new code.',
};

/** A name is a search term. Only the selected recipient on the next screen can be paid.
 * Links are parsed locally without loading a page or passing fragments to the service. */
export function identify(raw: string, origin: string): PayTarget {
  const unknown: PayTarget = {
    kind: 'unknown',
    value: '',
    why: 'Recipient unclear. Check the details or ask for a new code.',
  };
  if (raw.length > 2048 || /\p{C}/u.test(raw)) return unknown;
  const value = raw.trim();
  const checkout = origin + '/pay/';
  if (value.startsWith(checkout)) {
    // Behind the # stands the address that its seller's app wrote there.
    const [, code, to] = /^([A-Za-z0-9_-]{12,40})(#to=0x[0-9a-fA-F]{40})?$/.exec(value.slice(checkout.length)) ?? [];
    if (code === undefined) return unknown;
    rememberLink(code, to ?? '');
    return { kind: 'checkout', value: code };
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
  if (looksLikeCode(value)) {
    const code = readCode(value);
    return code.ok ? unknown : { ...unknown, why: UNREAD[code.why] };
  }
  if (/^0x\S*$/i.test(value))
    return isAddress(value) && !/^0x0{36}(?:0000|dead)$/i.test(value)
      ? { kind: 'address', value }
      : { ...unknown, why: 'Check the wallet address and its capital letters.' };
  if (!/^@?[A-Za-z][A-Za-z0-9 _'-]{0,47}$/.test(value)) return unknown;
  return { kind: 'person', value };
}
