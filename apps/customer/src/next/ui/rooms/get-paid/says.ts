/** The words of the Get paid room, for whoever sells. */
import { add, cmp, sub } from '../../../base/dec.ts';
import type { Ahead, Came, Member, Morning, Offer, Purchase, WebOrder } from '../../../plug/rooms/get-paid.ts';
import { dayOf, hasPaid, isAllBack, isChecking, paymentSays, sum, when } from '../../../get-paid/words.ts';
import { clockTime as clock } from '../../../../shared/time.ts';

export const timeOf = (at: string): string => when(at);
/** "about 2 minutes". A guess is never said to the second. */
export const about = (seconds: number): string => {
  if (seconds < 90) return 'a minute';
  const minutes = Math.ceil(seconds / 60);
  return minutes < 90 ? `${minutes} minutes` : `${Math.ceil(minutes / 60)} hours`;
};
/** What is on its way, and when what arrived can't be taken back any more. */
export function arrives({ amount, count, certainIn }: NonNullable<Morning['coming']>): string | null {
  const said = [
    count > 0 ? `${sum(amount)} more pending.` : null,
    certainIn !== null && certainIn > 0 ? `Estimated confirmation in ${about(certainIn)}.` : null,
  ].filter(Boolean);
  return said.length > 0 ? said.join(' ') : null;
}
/** Where an order of a web shop stands. Nothing is called paid before the network can't take it back. */
export function orderSays({ state, received, givenBack, dueAt }: Pick<WebOrder, 'state' | 'received' | 'givenBack' | 'dueAt'>): string {
  if (givenBack !== '0') return givenBack === received ? 'Refunded' : `Paid, ${sum(givenBack)} refunded`;
  const SAYS: Record<WebOrder['state'], string> = {
    open: `Not paid. Can be paid until ${when(dueAt)}`,
    busy: 'Payment on its way',
    received: 'Received, confirming',
    paid: 'Paid',
    over: 'Expired, not paid',
  };
  return SAYS[state];
}
/** All of it is back with whoever paid. One that they signed and nobody sent yet isn't. */
export const isGone = ({ left, backComing, toSend, waiting }: Pick<Came, 'left' | 'backComing' | 'toSend' | 'waiting'>): boolean =>
  left === '0' && backComing === '0' && !toSend && !waiting?.length;
/** They said yes to it, and their wallet hasn't sent it: nobody else can, so they have to read it. */
export const notSentSays = ({ amount, until, over }: NonNullable<Came['toSend']>): string =>
  over
    ? `Your refund of ${sum(amount)} wasn’t sent. You can start it again in a few minutes.`
    : `Your refund of ${sum(amount)} isn’t sent yet. You can send it until ${clock(until)}.`;
/** Before they give some of it back: what stays, and when the rest leaves. Until then it is theirs to keep there, because nobody holds it for them. */
export function leavesSays({ left, final }: Pick<Came, 'left' | 'final'>, amount: string): string {
  const part = cmp(amount, left) < 0;
  const keeps = part ? `You keep ${sum(sub(left, amount))}. ` : '';
  return `${keeps}The refund leaves your wallet ${final ? 'right away.' : 'once this payment is confirmed. Keep the money there until then.'}`;
}
/** They have given it back, and it hasn't left yet: whoever spends it meanwhile keeps the other one waiting. */
export function keepSays({ backComing, final, wallet, ownBack }: Pick<Came, 'backComing' | 'final' | 'wallet' | 'ownBack'>): string | null {
  // What their own wallet sends has left it already.
  if (wallet === null || backComing === '0' || ownBack) return null;
  return `${final ? 'The refund is about to leave' : 'The refund leaves once this payment is confirmed, in a few minutes'}. Keep ${sum(backComing)} in your wallet until then.`;
}
/**
 * What came, what of it was given back, and where the rest lies. A card pays into Spending, everything else into the wallet. For whoever has no Spending
 * (`spends`) a card's dollars come into the wallet too, a minute or two later, and nothing here says when they did.
 */
export function partsSay({ got, back, wallet, spending }: NonNullable<Morning['parts']>, spends: boolean | null): string {
  // The sum itself stands above it, so it is taken apart only when it lies in two places.
  const lies =
    spending !== '0' && !spends
      ? spends === null
        ? null
        : 'Into your wallet.'
      : wallet !== '0' && spending !== '0'
        ? `${sum(wallet)} in your wallet, ${sum(spending)} in Spending.`
        : wallet !== '0'
          ? 'In your wallet.'
          : spending !== '0'
            ? 'In Spending.'
            : null;
  return [back === '0' ? null : `Received ${sum(got)}, refunded ${sum(back)}.`, lies].filter(Boolean).join(' ');
}
/** By the days of wherever this person is. */
export function byDay({ days }: Pick<Ahead, 'days'>): { day: string; amount: string; count: number }[] {
  const by = new Map<string, { day: string; amount: string; count: number }>();
  for (const { at, amount, count } of days) {
    const day = dayOf(at),
      was = by.get(day);
    by.set(day, { day, amount: was ? add(was.amount, amount) : amount, count: (was?.count ?? 0) + count });
  }
  return [...by.values()];
}
/** Made-up people buy here and nowhere else, so that whoever sells never takes one of them for a member. */
export const EXAMPLE = 'Example group';
export const isExample = ({ title }: Pick<Offer, 'title'>): boolean => title === EXAMPLE;
/** Where a purchase of theirs stands, in the few words of a row. */
export function stateOf(p: Purchase): string {
  const until = p.paidUntil === null ? null : when(p.paidUntil, p.every),
    back = p.payments[0]?.back ?? '0';
  switch (p.state) {
    case 'to_sign':
      return 'Not authorized yet';
    case 'to_fund':
      return 'Awaiting funds';
    case 'door':
      return 'Authorized. Open the chat to join';
    case 'going':
      return 'Payment pending';
    case 'on':
      if (p.kind === 'member' && until) return hasPaid(p) || p.next === null ? `Paid until ${until}` : `First payment on ${until}`;
      return isAllBack(p) ? 'Refunded' : back === '0' ? 'Paid' : `Paid, ${sum(back)} refunded`;
    case 'short':
      return 'Past due';
    case 'paused':
      return isChecking(p) ? 'Check in progress' : 'Paused. Nothing is charged';
    case 'ends':
      return `Canceled. Access until ${until ?? 'now'}`;
    case 'over':
      return 'Ended';
    case 'unclear':
      return 'Can’t be read right now';
  }
}
/** Where a member stands, as their leader needs it. */
export function memberSays(m: Member, every: Purchase['every']): string {
  const until = m.paidUntil === null ? null : when(m.paidUntil, every),
    last = m.payments.at(-1);
  if (m.invite !== null) {
    if (m.state === 'over') return 'Invited. Paid period ended, but the link still works';
    return until === null ? 'Invited, not joined yet' : `Invited, not joined yet. Paid you until ${until}`;
  }
  if (m.state === 'over') return 'Membership ended';
  if (m.state === 'ends') return `Canceled, access until ${until ?? 'now'}`;
  if (m.state === 'short') return `Past due${m.outAt ? `, access ends ${when(m.outAt, every)}` : ''}`;
  if (m.state === 'unclear') return 'Can’t be read right now';
  if (m.seat === 'link' || m.seat === 'ask') return 'Hasn’t joined the group yet';
  if (m.seat === 'refused') return 'Removed by you';
  if (m.seat === 'left') return 'Left the group';
  // Whoever was brought along has paid their leader elsewhere.
  if (until !== null && !m.brought && !hasPaid(m)) return `Free trial until ${until}`;
  return until !== null ? `Paid until ${until}` : last ? paymentSays(last) : 'Joining';
}
