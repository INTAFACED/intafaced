/** The words of the Get paid room, for whoever sells. */
import { add, cmp, sub } from '../../../base/dec.ts';
import type { Ahead, Came, Member, Morning, Offer, Purchase } from '../../../plug/rooms/get-paid.ts';
import { dayOf, hasPaid, isChecking, paymentSays, sum, when } from '../../../get-paid/words.ts';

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
    count > 0 ? `${sum(amount)} more on ${count === 1 ? 'its' : 'their'} way.` : null,
    certainIn !== null && certainIn > 0 ? `The newest is certain in about ${about(certainIn)}.` : null,
  ].filter(Boolean);
  return said.length > 0 ? said.join(' ') : null;
}
/** Before they give some of it back: what stays, and when the rest leaves. Until then it is theirs to keep there, because nobody holds it for them. */
export function leavesSays({ left, final }: Pick<Came, 'left' | 'final'>, amount: string): string {
  const part = cmp(amount, left) < 0;
  const what = part ? `${sum(sub(left, amount))} of it stays with you. The rest` : 'It';
  return `${what} ${final ? 'leaves your wallet at once.' : 'leaves your wallet once this payment is certain. Keep it there until then.'}`;
}
/** They have given it back, and it hasn't left yet: whoever spends it meanwhile keeps the other one waiting. */
export function keepSays({ backComing, final, wallet }: Pick<Came, 'backComing' | 'final' | 'wallet'>): string | null {
  if (wallet === null || backComing === '0') return null;
  return `${final ? 'It is about to leave' : 'It leaves once this payment is certain, in a few minutes'}. Keep ${sum(backComing)} in your wallet until then.`;
}
/** What came, what of it was given back, and where the rest lies: a card pays into Spending, everything else into the wallet. */
export function partsSay({ got, back, wallet, spending }: NonNullable<Morning['parts']>): string {
  // The sum itself stands above it, so it is taken apart only when it lies in two places.
  const lies =
    wallet !== '0' && spending !== '0'
      ? `${sum(wallet)} is in your wallet, ${sum(spending)} in Spending.`
      : wallet !== '0'
        ? 'It is in your wallet.'
        : spending !== '0'
          ? 'It is in Spending.'
          : null;
  return [back === '0' ? null : `${sum(got)} came in, and ${got === back ? 'all of it' : sum(back)} was given back.`, lies]
    .filter(Boolean)
    .join(' ');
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
  const until = p.paidUntil === null ? null : when(p.paidUntil, p.every);
  switch (p.state) {
    case 'to_sign':
      return 'Not signed yet';
    case 'to_fund':
      return 'Waits for your money';
    case 'door':
      return 'Signed. Open the chat to get in';
    case 'going':
      return 'On its way';
    case 'on':
      return p.kind === 'member' && until ? (hasPaid(p) || p.next === null ? `Paid until ${until}` : `First payment on ${until}`) : 'Paid';
    case 'short':
      return 'This one isn’t paid';
    case 'paused':
      return isChecking(p) ? 'Still being checked' : 'Paused. Nothing is charged';
    case 'ends':
      return `Stopped. In until ${until ?? 'now'}`;
    case 'over':
      return 'Over';
    case 'unclear':
      return 'Can’t be read right now';
  }
}
/** Where a member stands, as their leader needs it. */
export function memberSays(m: Member, every: Purchase['every']): string {
  const until = m.paidUntil === null ? null : when(m.paidUntil, every),
    last = m.payments.at(-1);
  if (m.invite !== null) {
    if (m.state === 'over') return 'Their time is over, and they haven’t signed. Their link still works';
    return until === null ? 'Hasn’t signed yet' : `Paid you until ${until}. Hasn’t signed yet`;
  }
  if (m.state === 'over') return 'Left';
  if (m.state === 'ends') return `Stopped, in until ${until ?? 'now'}`;
  if (m.state === 'short') return `Hasn’t paid this one${m.outAt ? `, out by ${when(m.outAt, every)}` : ''}`;
  if (m.state === 'unclear') return 'Can’t be read right now';
  if (m.seat === 'link' || m.seat === 'ask') return 'Hasn’t come through the door yet';
  if (m.seat === 'refused') return 'You put them out';
  if (m.seat === 'left') return 'Left the group';
  // Whoever was brought along has paid their leader elsewhere.
  if (until !== null && !m.brought && !hasPaid(m)) return `In their free days, until ${until}`;
  return until !== null ? `Paid until ${until}` : last ? paymentSays(last) : 'On their way';
}
