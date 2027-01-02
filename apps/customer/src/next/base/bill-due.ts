/** When a bill is due and whether it goes. What is said of one that didn't (`bill-goes.ts`) comes later. */
import type { BillLike, Wait, BillGoes } from './bill-goes.ts';

export const dueOf = (b: BillLike): number => ('dueAt' in b ? Date.parse(b.dueAt) : Number(b.dueMs));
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
