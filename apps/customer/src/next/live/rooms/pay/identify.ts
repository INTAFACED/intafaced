import { bankAccount, testCounter } from '@intafaced/rail-kit';
import type { PayTarget } from '../../../plug/rooms/pay.ts';

export const counter = testCounter('stand-in');

/** A name is a search term. Only the selected recipient on the next screen can be paid.
 * Links are parsed locally without loading a page or passing fragments to the service. */
export function identify(raw: string, origin: string): PayTarget {
  const unknown: PayTarget = { kind: 'unknown', value: '' };
  if (raw.length > 2048 || /\p{C}/u.test(raw)) return unknown;
  const value = raw.trim();
  const path = origin + '/my/pay/bill/';
  if (value.startsWith(path)) {
    const id = value.slice(path.length);
    return /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/.test(id) ? { kind: 'bill', value: id } : unknown;
  }
  const account = bankAccount(value);
  if (account) return { kind: 'bank', account, value: '' };
  if (/^(?:DE|GB|UK|US|ID)[: -]*\d/i.test(value)) return unknown;
  const shop = counter.inspect(value);
  if (shop) return { kind: 'shop', value: '', shop };
  if (/^0x/i.test(value)) return /^0x[a-fA-F0-9]{40}$/.test(value) && !/^0x0{40}$/.test(value) ? { kind: 'address', value } : unknown;
  if (!/^@?[\p{L}][\p{L}\p{N} _'-]{0,47}$/u.test(value)) return unknown;
  return { kind: 'person', value };
}
