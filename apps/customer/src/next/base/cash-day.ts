import { noBetter } from './cents.ts';
import { add, cmp, isZero, sub } from './dec.ts';
import { goesNow } from './spend-now.ts';
import type { CashDay } from '../plug/cash-day.ts';
import type { Pocket, SpendNow } from '../plug/spend.ts';
import type { PayNow } from '../plug/pay.ts';
import type { Dec } from '../plug.ts';

export type CashReading =
  | { why: string }
  | {
      /** The places in the cents that come to what is free. */
      places: Readonly<Record<Pocket, Dec>>;
      /** In the cent that takes the closing balance to what is free. */
      promised: Dec;
      payable: Dec;
      held: Dec;
      more: NonNullable<PayNow['today']>['more'];
    };

/** Recheck the independently read closing against Pay before showing any statement total. A
 * signature can reserve wallet money without moving it. It belongs below the bookings. */
export function checkCash(day: CashDay, spend: SpendNow, pay: PayNow, frozen: boolean, sharedLimit = false): CashReading {
  const pocket = (name: Pocket, parts = spend.parts) => {
    const rows = parts.filter((p) => p.pocket === name);
    return !rows.length ? '0' : rows.length === 1 ? rows[0]!.amount : null;
  };
  const wallet = pocket('wallet'),
    savings = pocket('savings'),
    bank = pocket('spending');
  if (bank === null || cmp(bank, noBetter(day.spendingCash)) !== 0) return { why: 'Waiting for Spending and its statement to agree.' };
  if (savings === null || cmp(savings, noBetter(day.savingsCash)) !== 0)
    return { why: 'Waiting for available savings and their statement to agree.' };
  // Exact until here: what is free is rounded down once, in the wallet and in the sum of all places.
  const free = sub(day.walletCash, spend.promised ?? '0');
  if (wallet === null || cmp(wallet, noBetter(free)) !== 0) return { why: 'Waiting for the wallet and its statement to agree.' };
  if (pay.most === null || pay.saved === null || pay.away) return { why: 'The amount available to pay from the wallet is unknown.' };
  const stopped = spend.stopped || pay.stopped || pay.off;
  const { sum: payable } = goesNow(spend, pay, frozen);
  if (sharedLimit && !stopped && pay.today && cmp(payable, pay.today.left) > 0)
    return { why: 'Waiting for Pay and the daily limit to agree.' };
  if (
    cmp(payable, '0') < 0 ||
    cmp(payable, spend.now) > 0 ||
    cmp(noBetter(add(free, day.savingsCash, day.spendingCash)), spend.now) !== 0 ||
    cmp(noBetter(add(day.walletCash, day.savingsCash, day.spendingCash)), day.closingCash) !== 0
  )
    return { why: 'The amounts in Pay are changing. Checking them again.' };
  const sum = day.changes.reduce((amount, line) => add(amount, line.amount), day.openingCash);
  if (cmp(sum, day.closingCash) !== 0) return { why: 'The entries and the closing balance don’t agree.' };
  const held = sub(spend.now, payable);
  const more = !frozen && !stopped && !isZero(held) && pay.today && cmp(pay.today.left, payable) === 0 ? pay.today.more : null;
  const inCents = (name: Pocket, alone: Dec): Dec => pocket(name, spend.split) ?? alone;
  return {
    payable,
    held,
    more,
    promised: sub(day.closingCash, spend.now),
    places: { spending: inCents('spending', bank), wallet: inCents('wallet', wallet), savings: inCents('savings', savings) },
  };
}
