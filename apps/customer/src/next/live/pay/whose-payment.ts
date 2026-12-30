/** What each payment between people was, by its transaction, so that the list of what moved can say a name where the network only knows an address. */
import type { Link, Overview, Payment } from '@intafaced/personal-pay-contract';
import { cell } from '../cell';
import { YOUR_LINK, type Between } from '../money/moved';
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
/** What was known of this person's payments stays: a link says only its newest transaction. */
export function tellBetween(user: string, o: Overview): void {
  const was = read.read(),
    before = 'value' in was && was.value.user === user ? was.value.by : NONE;
  read.set({ is: 'known', value: { user, by: { ...before, ...betweenOf(o) } }, at: 0 });
}
export const between = derive((get): Between => {
  const now = get(read);
  return 'value' in now && now.value.user === get(userId) ? now.value.by : NONE;
});
