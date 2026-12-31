/** All totals must be in the customer's same debit currency. The quoted cost
 * includes conversion, charges and any unusable remainder on a pass. */
export interface Quote {
  way: 'bank' | 'qr' | 'card' | 'pass';
  merchant: string;
  currency: string;
  minor: bigint;
  debitCurrency: string;
  principal: bigint | null;
  fee: bigint | null;
  remainder: bigint | null;
  accepted: boolean | null;
  until: number;
}
export type Bill = Pick<Quote, 'merchant' | 'minor' | 'currency' | 'debitCurrency'>;
export function compareWays(bill: Bill, quotes: readonly Quote[], { now, waiting }: { now: number; waiting: boolean }) {
  const rows = quotes.map((q) => {
    let reason: string | null = null;
    if (waiting) reason = 'Checking the first payment';
    else if (!bill.merchant || bill.minor <= 0n || q.merchant !== bill.merchant || q.currency !== bill.currency || q.minor !== bill.minor)
      reason = 'Different bill';
    else if (q.accepted !== true) reason = q.accepted === false ? 'Not accepted here' : 'Acceptance unknown';
    else if (!Number.isSafeInteger(q.until) || !Number.isSafeInteger(now) || q.until <= now) reason = 'Quote expired';
    else if (
      q.debitCurrency !== bill.debitCurrency ||
      q.principal === null ||
      q.fee === null ||
      q.remainder === null ||
      q.principal <= 0n ||
      q.fee < 0n ||
      q.remainder < 0n
    )
      reason = 'Total unknown';
    else return { way: q.way, total: q.principal + q.fee + q.remainder, reason: null };
    return { way: q.way, total: null, reason };
  });
  return rows.sort((a, b) => (a.total === b.total ? 0 : a.total === null ? 1 : b.total === null || a.total < b.total ? -1 : 1));
}
