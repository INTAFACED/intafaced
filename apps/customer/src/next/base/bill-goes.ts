/**
 * When a bill leaves Spending, and why it doesn't. This is the only place that works it out: every screen asks here, so that none of them says "it
 * leaves tomorrow" of a bill that a freeze holds back (ui/bill-goes.test.ts looks for one that decides by itself).
 */
import { clockTime, dayDate } from '../../shared/time.ts';
import type { DueBill, PaydayEdit } from '../plug/payday.ts';
import type { BankOrder } from '../plug/rooms/bank.ts';
import { billGoes, dueOf } from './bill-due.ts';

const DAY_MS = 86_400_000;
/** What the bank says of one bill, the same for one of the list and for one that goes by bank transfer. */
export type BillLike =
  | (Pick<DueBill, 'dueAt' | 'leavesAt' | 'pause' | 'releaseFrozen' | 'why' | 'wait'> & { stage: DueBill['stage'] | 'draft' })
  | Pick<BankOrder, 'stage' | 'dueMs' | 'leavesMs' | 'pause' | 'why' | 'wait' | 'toSign'>;
/** Why one that is still to leave hasn't yet. Null: nothing is in its way. */
export type Wait = 'day' | 'new' | 'turn' | 'money' | 'bank' | null;
export type BillGoes =
  | { readonly is: 'over' | 'sent' }
  /** It may have gone already, and nobody can say so for certain. */
  | { readonly is: 'going' }
  /** They called it off. `held`: its money comes back only once the account is open. */
  | { readonly is: 'ending'; readonly held: boolean }
  /** It fell due during a freeze. From then on only the person says what becomes of it. `later`: even after their yes a new recipient's day comes first. */
  | { readonly is: 'asks'; readonly freeze: string; readonly later: boolean }
  /** The account is frozen, so it doesn't leave. */
  | { readonly is: 'paused'; readonly due: boolean }
  /** Whether the account is frozen can't be read, so nobody can say that it leaves. */
  | { readonly is: 'unsure' }
  /** It leaves by itself. `from`: not before this. `set`: its money is out of Spending already, null where that is being checked. */
  | { readonly is: 'leaves'; readonly from: number; readonly due: boolean; readonly set: boolean | null; readonly wait: Wait };

const LIMIT = {
  '1000': 'Your $1,000 a day for cards and transfers',
  '5000': 'Your $5,000 a day for bills',
  some: 'Your daily limit',
};
export const billTime = (at: number): string => `${dayDate(at)}, ${clockTime(at)}`;
/** A time that somebody promised, in whole minutes as it is read, and never earlier than what was promised. */
export const wholeMinute = (at: number): number => Math.ceil(at / 60_000) * 60_000;
/** What becomes of it, in one or two sentences. Null for one that has left or is over: its receipt says more than this could. */
export function billSays(b: BillLike, now = Date.now(), frozen = false): string | null {
  const goes = billGoes(b, now, frozen);
  switch (goes.is) {
    case 'over':
      return null;
    case 'sent':
      return b.stage === 'accepted' || b.stage === 'on_way' ? null : 'Waiting for the bank’s receipt. Don’t pay it a second time.';
    case 'going':
      return 'It may already be paid. The bank is checking. Don’t pay it a second time.';
    case 'ending':
      return goes.held
        ? 'It won’t be paid. The money stays set aside until your account is open again.'
        : 'Cancelled. The bank is checking that the money is back.';
    case 'asks':
      return 'Not paid: your account was frozen. You decide what happens with it.';
    case 'paused':
      return goes.due ? 'It is due and isn’t paid: your account is frozen.' : 'It isn’t paid while your account is frozen.';
    case 'unsure':
      return 'Checking whether it can leave. Nothing leaves until that is certain.';
    case 'leaves':
  }
  const { from, due, set, wait } = goes;
  // Out of their own wallet: nothing is set aside, and nothing leaves without their signature.
  if ('toSign' in b && b.toSign)
    return b.toSign.now
      ? `You can pay it until ${billTime(Number(b.toSign.untilMs))}.`
      : `New recipient or larger amount, so you can pay it from about ${billTime(from)}. Not you? Cancel it.`;
  if (wait === 'turn') {
    const at = Number(b.wait?.fromMs);
    return at > now
      ? `The bank can set it aside from ${billTime(at)}. Until then the money stays free in Spending.`
      : 'Checking whether the bank has set it aside.';
  }
  if (b.stage === 'draft') {
    if (wait === 'money') return 'There isn’t enough free in Spending. If you confirm, the bank will wait for the full amount.';
    if (wait === 'bank') return 'The bank couldn’t confirm when this bill can leave.';
    const after = from > dueOf(b) ? ` It could leave from about ${billTime(from)}.` : '';
    if (wait === 'new') return 'This may miss its due time because the recipient is new or the amount is larger.' + after;
    if (wait === 'day') return `${LIMIT[b.wait?.limit ?? 'some']} has no room for it yet.${after}`;
    return null;
  }
  if (from + DAY_MS <= now) return 'The due day has passed. Wait for the bank to confirm payment or release before paying another way.';
  if (set === null) return 'Checking with the bank whether it is set aside.';
  if (wait === 'bank') return 'The bank hasn’t answered yet. We ask again by ourselves.';
  const start = set ? 'Set aside. ' : '';
  if (wait === 'day')
    return `${start}${LIMIT[b.wait?.limit ?? 'some']} has no room for it yet. ${
      from > now && b.wait?.fromMs ? `We try again from about ${billTime(from)}.` : 'It goes as soon as there is.'
    }${set ? '' : ' Keep the money free until then.'}`;
  if (wait === 'new') return `${start}New recipient or larger amount, so it can leave from about ${billTime(from)}. Not you? Cancel it.`;
  if (!set)
    return due
      ? 'Past due and not set aside. Check free Spending. The bank will retry automatically.'
      : 'Waiting for the full amount. Keep it free in Spending.';
  return due
    ? 'Set aside and due now. It leaves as soon as the bank takes it.'
    : 'Set aside, so it’s already out of what you can spend. You can cancel until it leaves.';
}

/** Exactly the one that a freeze held back, named with that freeze: a second freeze makes it another question. Null: nothing is asked about it. */
export function missedBill(bill: DueBill, account?: string | undefined): Omit<Extract<PaydayEdit, { kind: 'bill' }>, 'action'> | null {
  const goes = billGoes(bill),
    { id, name, amount, dueAt } = bill;
  return goes.is === 'asks' ? { kind: 'bill', id, name, amount, dueAt, pause: goes.freeze, ...(account ? { account } : {}) } : null;
}
/** The list and the bank ask about the same freeze. Until they do, nobody can say who gets it. */
export const sameMiss = (bill: BillLike, order: BillLike | undefined): boolean => {
  const [a, b] = [billGoes(bill), order && billGoes(order)];
  return a.is === 'asks' && b?.is === 'asks' && a.freeze === b.freeze;
};
