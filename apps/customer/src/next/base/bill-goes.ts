/**
 * When a bill leaves Spending, and why it doesn't. This is the only place that works it out: every screen asks here, so that none of them says "it
 * leaves tomorrow" of a bill that a freeze holds back (ui/bill-goes.test.ts looks for one that decides by itself).
 */
import { clockTime, dayDate } from '../../shared/time.ts';
import type { DueBill, PaydayEdit } from '../plug/payday.ts';
import type { BankOrder } from '../plug/rooms/bank.ts';

const DAY_MS = 86_400_000;
/** What the bank says of one bill, the same for one of the list and for one that goes by bank transfer. */
export type BillLike =
  | (Pick<DueBill, 'dueAt' | 'leavesAt' | 'pause' | 'releaseFrozen' | 'why' | 'wait'> & { stage: DueBill['stage'] | 'draft' })
  | Pick<BankOrder, 'stage' | 'dueMs' | 'leavesMs' | 'pause' | 'why' | 'wait'>;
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

const dueOf = (b: BillLike): number => ('dueAt' in b ? Date.parse(b.dueAt) : Number(b.dueMs));
const REASON: Partial<Record<NonNullable<BillLike['wait']>['reason'], Wait>> = {
  day: 'day',
  firstDay: 'new',
  turn: 'turn',
  spending: 'money',
  bank: 'bank',
};

/** `frozen`: what the account says of itself. The bill says it too, and either is enough, because one may have been read before the other. */
export function billGoes(b: BillLike, now = Date.now(), frozen = false): BillGoes {
  const { stage, pause, wait } = b,
    due = dueOf(b),
    first = 'dueAt' in b ? b.leavesAt && Date.parse(b.leavesAt) : b.leavesMs && Number(b.leavesMs),
    told = wait?.fromMs === undefined ? 0 : Number(wait.fromMs),
    // A bank that says why also says from when. Until then the day of a new recipient stands in a field of its own.
    from = Math.max(due, first || 0, told || 0);
  switch (stage) {
    case 'paid':
    case 'cancelled':
    case 'arrived':
    case 'stopped':
    case 'returned':
    case 'returning':
    case 'kept':
      return { is: 'over' };
    case 'accepted':
    case 'on_way':
      return { is: 'sent' };
    case 'submitting':
    case 'review':
      return { is: 'going' };
    case 'cancelling':
      // A cancellation request can cross a payment already on its way to the bank.
      if (wait?.reason === 'bank') return { is: 'going' };
      return { is: 'ending', held: frozen || ('dueAt' in b && !!b.releaseFrozen) };
    case 'draft':
    case 'waiting':
    case 'reserved':
    case 'checking':
  }
  // The bank only says this of one that hasn't left, also while it looks for the money of it.
  if (/^\d+$/.test(pause ?? '')) return { is: 'asks', freeze: pause!, later: (first || 0) > now };
  if (pause === 'paused' || wait?.reason === 'frozen') return { is: 'paused', due: due <= now };
  if (wait?.reason === 'sent') return { is: 'sent' };
  if (stage === 'checking' && due <= now) return { is: 'going' };
  if (frozen) return { is: 'paused', due: due <= now };
  if (pause || wait?.reason === 'checking') return { is: 'unsure' };
  return {
    is: 'leaves',
    from,
    due: from <= now,
    set: stage === 'checking' ? null : stage === 'reserved',
    wait: (wait && REASON[wait.reason]) ?? (b.why === 'day' ? 'day' : stage === 'waiting' ? 'money' : first && first > now ? 'new' : null),
  };
}

const LIMIT = {
  '1000': 'Your $1,000 a day for cards and transfers',
  '5000': 'Your $5,000 a day for bills',
  some: 'Your daily limit',
};
export const billTime = (at: number): string => `${dayDate(at)}, ${clockTime(at)}`;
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
    if (wait === 'new') return 'This may miss its due time because the recipient is new.' + after;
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
  if (wait === 'new') return `${start}New recipient, so it can leave from about ${billTime(from)}. Not you? Cancel it.`;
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
