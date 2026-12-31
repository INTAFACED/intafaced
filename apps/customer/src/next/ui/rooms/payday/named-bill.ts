import type { BankHome, BankPart, BankPayee, BankPlan } from '../../../plug/rooms/bank.ts';
import { clean, inspect, checkInvoice, type InvoiceFields } from '../pay/received-invoice.ts';
import { cmp } from '../../../base/dec.ts';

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
export function namedReview(home: BankHome, label: string, fields: InvoiceFields, time: string, invoice: boolean, now: number) {
  const evidence = inspect(fields, home, !invoice);
  const due = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? Date.parse(fields.due + 'T' + time + ':00.000Z') : NaN;
  const problem =
    !label.trim() || label.trim().length > 60
      ? 'Name this bill.'
      : (evidence.problem ??
        (evidence.existing
          ? 'This invoice already has a payment.'
          : !Number.isSafeInteger(due) || due <= now || due > now + 366 * 86400000
            ? 'Choose a future time within one year.'
            : null));
  return { ...evidence, due, problem };
}
export async function prepareBill(
  bank: Pick<BankPart, 'save' | 'quote'>,
  reading: ReturnType<typeof namedReview>,
  label: string,
  savedId: string | null,
) {
  const checked = await checkInvoice(bank, reading);
  if (savedId && savedId !== checked.terms.payee) throw new Error('The bank returned a different account. Check the full account number.');
  const cents = BigInt(checked.terms.debit);
  const debit = String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
  if (cmp(debit, '5000') > 0) throw new Error('A bill can be at most $5,000.');
  const plan: BankPlan = { ...checked.terms, firstMs: String(reading.due), source: 'bill', billLabel: label.trim() };
  return { ...checked, plan, debit, leaves: Math.max(reading.due, Number(checked.preview.leavesMs ?? 0)) };
}
