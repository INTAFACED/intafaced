import { nearest } from './cents.ts';
import { add, cmp, isZero, min, neg, sub } from './dec.ts';
import type { CashDay } from '../plug/cash-day.ts';
import type { SpendNow } from '../plug/spend.ts';
import type { PayNow } from '../plug/pay.ts';
import type { Dec } from '../plug.ts';

export type CashReading =
  | { why: string }
  | {
      freeWallet: Dec;
      promised: Dec;
      payable: Dec;
      held: Dec;
      more: NonNullable<PayNow['today']>['more'];
    };

/** Recheck the independently read closing against Pay before showing any statement total. A
 * signature can reserve wallet money without moving it. It belongs below the bookings. */
export function checkCash(day: CashDay, spend: SpendNow, pay: PayNow, frozen: boolean, sharedLimit = false): CashReading {
  const pocket = (name: 'spending' | 'wallet' | 'savings') => {
    const rows = spend.parts.filter((p) => p.pocket === name);
    return !rows.length ? '0' : rows.length === 1 ? rows[0]!.amount : null;
  };
  const wallet = pocket('wallet'),
    savings = pocket('savings'),
    bank = pocket('spending');
  if (bank === null || cmp(bank, day.spendingCash) !== 0) return { why: 'Waiting for Spending and its statement to agree.' };
  if (savings === null || cmp(savings, day.savingsCash) !== 0)
    return { why: 'Waiting for available savings and their statement to agree.' };
  const promised = nearest(spend.promised ?? '0');
  if (wallet === null || cmp(add(wallet, promised), day.walletCash) !== 0)
    return { why: 'Waiting for the wallet and its statement to agree.' };
  if (pay.most === null || pay.saved === null) return { why: 'The amount available to pay from the wallet is unknown.' };
  const stopped = spend.stopped || pay.stopped || pay.off;
  const available = spend.today ?? spend.now;
  // Spend owns the split, including a stopped wallet. A newer stop can arrive before its split.
  const payable = frozen ? '0' : stopped && !spend.stopped ? min(available, spend.atShop ?? '0') : available;
  if (sharedLimit && !stopped && pay.today && cmp(payable, pay.today.left) > 0)
    return { why: 'Waiting for Pay and the daily limit to agree.' };
  if (
    cmp(payable, '0') < 0 ||
    cmp(payable, spend.now) > 0 ||
    cmp(add(wallet, savings, bank), spend.now) !== 0 ||
    cmp(sub(day.closingCash, promised), spend.now) !== 0
  )
    return { why: 'The amounts in Pay are changing. Checking them again.' };
  const sum = day.changes.reduce((amount, line) => add(amount, line.amount), day.openingCash);
  if (cmp(add(sum, neg(promised)), spend.now) !== 0) return { why: 'The entries and the closing balance don’t agree.' };
  const held = sub(spend.now, payable);
  const more = !frozen && !stopped && !isZero(held) && pay.today && cmp(pay.today.left, payable) === 0 ? pay.today.more : null;
  return { payable, held, more, promised, freeWallet: wallet };
}
