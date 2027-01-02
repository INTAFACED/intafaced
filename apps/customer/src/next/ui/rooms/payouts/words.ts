/** What a payout is called at each step, the same on a laptop and on the phone. */
import { add, places } from '../../../base/dec.ts';
import type { Dec, Time } from '../../../plug.ts';
import { untilWhen } from '../../../base/from-when.ts';
import { cash } from '../../columns/figure.ts';
import type { DeskRoom, RoomPayout, RoomSummary } from '../../../plug/rooms/payouts.ts';

export const TELLS = 'Pay a whole list of people at once, from your own wallet. A second person approves with you.';
export const peopleSays = (n: number): string => (n === 1 ? '1 person' : `${n} people`);
/** Every digit of an amount that leaves. A list from before only whole cents were taken can have more than two. */
export const exact = (of: Dec): string => cash(of, false, Math.max(2, places(of)));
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
/** `isOver`: their own daily limit refuses it now. Holding doesn't help before more can go. */
export const stateSays = (one: RoomSummary, isOver = false): string =>
  isOver
    ? 'Over your daily limit'
    : one.state === 'awaiting_approval' && one.waitsForMe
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
  // The second person hears the same of each one that was taken back, and whether it goes on is up to its owner.
  if (one.stoppedBy === 'stopped')
    return one.role === 'owner' ? 'This payout was stopped. It needs approval again.' : 'This payout was cancelled. Nobody was paid.';
  const { state, result, noteCode } = one;
  if (state === 'awaiting_approval' && !one.waitsForMe)
    return one.role === 'owner' && approver ? `Waiting for @${approver} to approve.` : 'Waiting for the others to approve.';
  if (state === 'paid' && result && result.returnedPeople > 0)
    return `${peopleSays(result.returnedPeople)} couldn’t be paid. ${exact(result.returned)} came back.`;
  if (state === 'expired') return 'Nobody was paid. Everybody has to approve within a day.';
  if (state === 'withdrawn') return one.role === 'owner' ? 'Nobody was paid. You can use the list again.' : 'Nobody was paid.';
  if (state === 'closed') return one.role === 'owner' ? 'Nobody was paid, and this payout is over. Make a new one.' : 'Nobody was paid.';
  return (noteCode && HOLDS[noteCode]) ?? null;
}
/** Dollars that a cancelled payout still keeps, one line for those that are on their way back and one for those that wait. */
export function heldSays({ held }: RoomPayout, now: Time): readonly string[] {
  const sum = (all: RoomPayout['held']): string => exact(all.reduce((so, one) => add(so, one.amount), '0')),
    [back, kept] = [held.filter((one) => one.stopping), held.filter((one) => !one.stopping)];
  return [
    ...(back.length ? [`${sum(back)}, being released`] : []),
    ...(kept.length ? [`${sum(kept)} ${untilWhen(Math.max(...kept.map((one) => Date.parse(one.until))), now)}`] : []),
  ];
}
/** What two people mean for this desk. Null: nothing is asked for. */
export const twoSays = ({ twoApproversFrom: from }: DeskRoom['limits']): string | null =>
  from === null ? null : `Payouts of ${cash(from).replace(/\.00$/, '')} or more need two people.`;
