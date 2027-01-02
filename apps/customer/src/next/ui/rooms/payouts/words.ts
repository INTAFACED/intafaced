/** What a payout is called at each step, the same on a laptop and on the phone. */
import { cash } from '../../columns/figure.ts';
import type { DeskRoom, RoomPayout, RoomSummary } from '../../../plug/rooms/payouts.ts';

export const TELLS = 'Pay a whole list of people at once, from your own wallet. A second person approves with you.';
export const peopleSays = (n: number): string => (n === 1 ? '1 person' : `${n} people`);
export const short = (address: string): string => (address.length > 14 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address);

const STATE: Readonly<Record<RoomSummary['state'], string>> = {
  draft: 'Draft',
  awaiting_approval: 'Waiting for approval',
  approved: 'Approved',
  sending: 'Sending',
  seen: 'Sending',
  paid: 'Paid',
  expired: 'Approval expired',
  withdrawn: 'Cancelled',
  closed: 'Not paid',
};
export const stateSays = (one: RoomSummary): string =>
  one.state === 'awaiting_approval' && one.waitsForMe
    ? 'Waits for you'
    : one.state === 'draft' && one.errors > 0
      ? 'Needs changes'
      : STATE[one.state];
/** Something goes on by itself, so the page looks again soon. */
export const isMoving = ({ state, final }: RoomSummary): boolean =>
  state === 'awaiting_approval' || state === 'approved' || state === 'sending' || state === 'seen' || (state === 'withdrawn' && !final);
/** What holds an approved one up, where somebody can do something about it or has to know. */
const HOLDS: Partial<Readonly<Record<NonNullable<RoomSummary['noteCode']>, string>>> = {
  insufficient_balance: 'There isn’t enough in the wallet. It goes out as soon as there is.',
  payments_wait: 'We can’t check the wallet right now. It goes out as soon as we can.',
  earlier_approval_open: 'An earlier approval of this list is still open. It goes on when that has ended.',
  nothing_sent_now: 'Nothing is sent right now. It goes out as soon as we can send again.',
  no_network_fees_now: 'Nothing is sent right now. It goes out as soon as we can send again.',
};
export function nowSays(one: RoomPayout, approver: string | null): string | null {
  if (one.stoppedBy === 'frozen') return 'Your account was frozen after you approved, so this was stopped. It needs approval again.';
  if (one.stoppedBy === 'stopped') return 'This payout was stopped. It needs approval again.';
  const { state, result, noteCode } = one;
  if (state === 'awaiting_approval' && !one.waitsForMe)
    return one.role === 'owner' && approver ? `Waiting for @${approver} to approve.` : 'Waiting for the others to approve.';
  if (state === 'paid' && result && result.returnedPeople > 0)
    return `${peopleSays(result.returnedPeople)} couldn’t be paid. ${cash(result.returned)} came back.`;
  if (state === 'expired') return 'Nobody was paid. Everybody has to approve within a day.';
  if (state === 'withdrawn') return one.role === 'owner' ? 'Nobody was paid. You can use the list again.' : 'Nobody was paid.';
  if (state === 'closed') return one.role === 'owner' ? 'Nobody was paid, and this payout is over. Make a new one.' : 'Nobody was paid.';
  return (noteCode && HOLDS[noteCode]) ?? null;
}
/** What two people mean for this desk. Null: nothing is asked for. */
export const twoSays = ({ twoApproversFrom: from }: DeskRoom['limits']): string | null =>
  from === null ? null : `Payouts of ${cash(from).replace(/\.00$/, '')} or more need two people.`;
