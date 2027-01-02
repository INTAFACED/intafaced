/** What each payment between people was, by its transaction, so that the list of what moved can say a name where the network only knows an address. */
import type { Link, Overview, Payment } from '@intafaced/personal-pay-contract';
import { cell } from '../cell';
import { YOUR_LINK } from '../../base/pay-link-names';
import type { Between } from '../money/moved';
import { later } from '../later';
import { nextDoor } from '../next-door';
import { userId } from '../services';
import { derive } from '../store';

const NONE: Between = {};
const read = cell<{ readonly user: string; readonly by: Between }>({ is: 'known', value: { user: '', by: NONE }, at: 0 });

export function betweenOf(o: Overview): Between {
  const by: Record<string, string> = {};
  const put = (tx: Payment['transaction'], name: string | null): void => {
    if (tx && name) by[tx.hash.toLowerCase()] = name;
  };
  const other = (p: Pick<Payment, 'from' | 'to'>): string | null => {
    const { handle } = p.from.me ? p.to : p.from;
    return handle && `@${handle}`;
  };
  const shares = o.bills.flatMap((b) => b.shares),
    repeated = o.repeats.flatMap((r) => r.payments.map((one) => one.payment));
  for (const p of [...o.sent, ...o.received, ...o.asked, ...o.toAnswer, ...shares, ...repeated]) put(p.transaction, other(p));
  o.links.forEach((l: Link) => put(l.transaction, l.from.me ? YOUR_LINK : l.from.handle && `@${l.from.handle}`));
  return by;
}
/** What was known of this person's payments stays: a link says only its newest transaction. True: something moved since the last time. */
export function tellBetween(user: string, o: Overview): boolean {
  const was = read.read(),
    before = 'value' in was && was.value.user === user ? was.value.by : null,
    now = betweenOf(o);
  read.set({ is: 'known', value: { user, by: { ...before, ...now } }, at: 0 });
  return before !== null && Object.keys(now).some((tx) => !(tx in before));
}
/**
 * The contract that holds the money of every link, as the service names it when one is made or opened. It is the same for everybody and says nothing
 * about anybody, so it stays in this browser: a link that is collected says a transaction that isn't in its maker's own list.
 */
const LINKS_AT = 'intafaced.next.links-at';
const linksAt = cell<string | null>({ is: 'known', value: stands(), at: 0 });
function stands(): string | null {
  try {
    const at = localStorage.getItem(LINKS_AT);
    return at && /^0x[0-9a-f]{40}$/.test(at) ? at : null;
  } catch {
    return null;
  }
}
export function tellLinksAt(address: string | undefined): void {
  const at = address?.toLowerCase();
  if (!at || !/^0x[0-9a-f]{40}$/.test(at) || stands() === at) return;
  linksAt.set({ is: 'known', value: at, at: 0 });
  try {
    localStorage.setItem(LINKS_AT, at);
  } catch {
    // Known for as long as the page is open.
  }
}
/** What they sold and bought by a link. Its file comes only for somebody who is signed in where Get paid runs. */
const sales = later(() => import('../rooms/get-paid/moved')),
  sold = sales.live((now) => now.sold);
/** Whom they paid through a partner: a shop abroad, a bill. */
const spends = later(() => import('./spends-moved')),
  spent = spends.live((now) => now.spent);
/** What a payout desk paid, and what one paid them. */
const payouts = later(() => import('./payouts-moved')),
  paidOut = payouts.live((now) => now.paidOut);
const sells = derive((get): boolean => {
  const rooms = get(nextDoor);
  return get(userId) !== null && 'value' in rooms && rooms.value.some((one) => one.name === 'get-paid');
});
const pays = derive((get): boolean => {
  const rooms = get(nextDoor);
  return get(userId) !== null && 'value' in rooms && rooms.value.some((one) => one.name === 'people-pay');
});
const desks = derive((get): boolean => {
  const rooms = get(nextDoor);
  return get(userId) !== null && 'value' in rooms && rooms.value.some((one) => one.name === 'firm-payouts');
});
export const between = derive((get): Between => {
  const now = get(read),
    links = get(linksAt),
    people = 'value' in now && now.value.user === get(userId) ? now.value.by : NONE,
    trade = get(sells) ? get(sold) : null,
    shops = get(pays) ? get(spent) : null,
    firms = get(desks) ? get(paidOut) : null,
    by = {
      ...(trade && 'value' in trade ? trade.value : {}),
      ...(shops && 'value' in shops ? shops.value : {}),
      ...(firms && 'value' in firms ? firms.value : {}),
      ...people,
    };
  return 'value' in links && links.value ? { ...by, [links.value]: YOUR_LINK } : by;
});
