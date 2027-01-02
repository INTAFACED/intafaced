/** The link with which a shop that isn't here yet joins while its customer waits: it opens the till, with the price the customer typed. */
import { plain } from './dec.ts';

/** What stands behind the till's own address in such a link. */
const GUEST = 'guest';
/** Nothing that is paid at a counter is larger. The shop can still type it. */
const DIGITS = 9;

/** `amount` in dollars, as typed and read. Null: the shop types it. */
export function shopJoinsLink(amount: string | null, origin: string): string {
  const [whole = '', rest = ''] = amount ? plain(amount).split('.') : [],
    cents = (whole + rest.padEnd(2, '0')).replace(/^0+/, '');
  return `${origin}/my/till/${GUEST}${/^[1-9]\d*$/.test(cents) && cents.length <= DIGITS && rest.length <= 2 ? `/${cents}` : ''}`;
}
/** What such a link says. Null: this is another page of the till. The shop reads the price and can change it, so a link never sells anything by itself. */
export function shopJoins(at: string): { readonly amount: string | null } | null {
  const [, cents] = new RegExp(`^${GUEST}(?:/([1-9]\\d{0,${DIGITS - 1}}))?$`).exec(at) ?? [null];
  if (cents === null) return null;
  const all = cents?.padStart(3, '0');
  return { amount: all ? `${all.slice(0, -2)}.${all.slice(-2)}` : null };
}
