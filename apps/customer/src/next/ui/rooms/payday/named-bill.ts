import { clockTime, dayIn, shownZone, utcDay, type Zone } from '../../../../shared/time.ts';
import { fromMinor } from '../family.tsx';
import type { BankHome, BankOrder, BankPart, BankPayee, BankPlan } from '../../../plug/rooms/bank.ts';
import { clean, inspect, checkInvoice, roomFor, type InvoiceFields, DAY_LIKE } from '../pay/received-invoice.ts';
import { cmp } from '../../../base/dec.ts';
import { cash } from '../../columns/figure.ts';
import { billZone, monthLater } from './monthly.ts';

export interface BillSeed {
  label: string;
  amount: string;
  day: string;
}

// Saved accounts show only their last digits. Never choose between accounts that end alike.
export function pastAccounts(home: BankHome) {
  const paid = new Set(home.orders.filter((o) => o.stage === 'arrived').map((o) => o.payee));
  return home.payees.filter((p) => paid.has(p.id));
}
export function fromPast(home: BankHome, saved: BankPayee) {
  const candidates = home.directory.filter(
    (d) => d.name === saved.name && d.country === saved.country && d.currency === saved.currency && clean(d.account).endsWith(saved.tail),
  );
  return candidates.length === 1 ? candidates[0] : null;
}
export interface BillAgain {
  label: string;
  payee: string;
  /** With its currency, as the form takes it. */
  amount: string;
  day: string;
  time: string;
}
/** The day of the month a paid bill had, in the first month that is still to come. A shorter month has its last day. */
export function againOf(order: BankOrder, label: string, now: number, zone: Zone = 'UTC'): BillAgain | null {
  const due = Number(order.dueMs);
  // One that comes every month comes by itself.
  if (order.monthly && !order.monthly.stopped) return null;
  if (order.stage !== 'arrived' || !Number.isSafeInteger(due)) return null;
  const [year = NaN, month = NaN, date = NaN] = dayIn(due, zone).split('-').map(Number),
    today = dayIn(now, zone);
  for (let ahead = 1; ahead <= 24; ahead++) {
    const last = new Date(Date.UTC(year, month + ahead, 0)).getUTCDate(),
      at = new Date(Date.UTC(year, month - 1 + ahead, Math.min(date, last)));
    if (Number.isNaN(at.getTime())) return null;
    const day = utcDay(at);
    if (day <= today) continue;
    return {
      label,
      payee: order.payee,
      amount: order.currency + ' ' + (order.currency === 'IDR' ? order.minor : fromMinor(order.minor)),
      day,
      time: clockTime(due, zone, { bare: true }),
    };
  }
  return null;
}
export function namedReview(
  home: BankHome,
  label: string,
  fields: InvoiceFields,
  time: string,
  invoice: boolean,
  now: number,
  zone: Zone = 'UTC',
  monthly = false,
) {
  const evidence = inspect(fields, home, !invoice);
  const due = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
    ? Date.parse(fields.due + 'T' + time + ':00.000' + (zone === 'UTC' ? 'Z' : zone === 'UTC+8' ? '+08:00' : ''))
    : NaN;
  const problem =
    !label.trim() || label.trim().length > 60
      ? 'Name this bill.'
      : (evidence.problem ??
        (evidence.existing
          ? 'This invoice already has a payment.'
          : !evidence.due
            ? DAY_LIKE
            : !Number.isSafeInteger(due) || clockTime(due, zone, { bare: true }) !== time || due <= now || due > now + 366 * 86400000
              ? 'Choose a future time within one year.'
              : monthly && evidence.price?.currency !== 'USD'
                ? 'Every month works for bills in US dollars. For another currency, set each one aside by itself.'
                : null));
  return { ...evidence, due, problem };
}
export async function prepareBill(
  bank: Pick<BankPart, 'save' | 'quote'>,
  reading: ReturnType<typeof namedReview>,
  label: string,
  savedId: string | null,
  monthly = false,
) {
  const checked = await checkInvoice(bank, reading);
  if (savedId && savedId !== checked.terms.payee) throw new Error('The bank returned a different account. Check the full account number.');
  const cents = BigInt(checked.terms.debit);
  const debit = String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
  if (cmp(debit, '5000') > 0) throw new Error('A bill can be at most $5,000.');
  const room = roomFor(checked, 'due');
  if (room.soon && cmp(debit, room.left) > 0)
    throw new Error('Only ' + cash(room.left) + ' remains for transfers within a day. Choose a later date or a smaller amount.');
  const timeZone = billZone(shownZone()),
    plan: BankPlan = {
      ...checked.terms,
      firstMs: String(reading.due),
      source: 'bill',
      billLabel: label.trim(),
      ...(monthly && { cadence: 'monthly', times: 'ongoing', timeZone, nextMs: String(monthLater(reading.due, timeZone)) }),
    };
  return { ...checked, plan, debit, room, leaves: Math.max(reading.due, Number(checked.preview.leavesMs ?? 0)) };
}

/** The bank's clock and other payments can change which limit applies between review and Hold. */
export async function billStillFits(bank: Pick<BankPart, 'quote'>, job: Awaited<ReturnType<typeof prepareBill>>) {
  const { plan, due, room } = job;
  const quote = await bank.quote(plan.payee, plan.minor);
  const { preview } = quote;
  if (
    !preview ||
    quote.debit !== plan.debit ||
    quote.payee !== plan.payee ||
    quote.currency !== plan.currency ||
    quote.minor !== plan.minor ||
    quote.fee !== plan.fee ||
    due <= Number(preview.atMs)
  )
    return false;
  const live = roomFor({ preview, due }, 'due');
  return live.soon === room.soon && live.left === room.left && Number(preview.leavesMs ?? 0) > due === job.leaves > due;
}
