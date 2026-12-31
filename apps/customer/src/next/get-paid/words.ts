/** The words of what is sold by a link, the same for whoever sells it and whoever buys it. */
import type { Every, Payment, Purchase, Seat } from '@intafaced/get-paid-contract';
import { formatAmount, mul, parseAmount, sum as add } from '@intafaced/money-math';
import { clockTime, dayDate } from '../../shared/time';

/** "$50", "$1,250.50". Never rounded: what stands below a cent is written out. */
export function sum(amount: string): string {
  const [whole = '0', rest = ''] = amount.split('.');
  const cents = rest.replace(/0+$/, '');
  return `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${cents === '' ? '' : `.${cents.padEnd(2, '0')}`}`;
}
/** So many payments of this much, to the last unit. */
export const times = (amount: string, count: number): string => formatAmount(mul(parseAmount(amount), parseAmount(String(count))));
/** All of these together. */
export const total = (amounts: readonly string[]): string => formatAmount(add(amounts.map(parseAmount)));
export const PER: Record<Every, string> = { month: 'a month', week: 'a week', minute: 'a minute' };
export const NEXT: Record<Every, string> = { month: 'the next month', week: 'the next week', minute: 'the next minute' };
export const CHAT = { telegram: 'Telegram', discord: 'Discord' } as const;
const units = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
export const counted: Record<Every, (n: number) => string> = {
  month: (n) => units(n, 'month'),
  week: (n) => units(n, 'week'),
  minute: (n) => units(n, 'minute'),
};

/** The day of something, or its time when that is today or it lasts only minutes. */
export function when(at: string, every: Every | null = null): string {
  if (every === 'minute') return clockTime(at, 'device', { seconds: true });
  return dayDate(at) === dayDate(Date.now()) ? clockTime(at) : dayDate(at);
}
export const dayOf = (at: string): string => dayDate(at);
export const who = (handle: string | null): string => (handle === null ? 'the seller' : `@${handle.replace(/^@/, '')}`);

const WHY: Record<NonNullable<Payment['why']>, string> = {
  seat: 'Charged once you are in',
  door: 'Kept back while the group’s bot can’t work',
  left: 'Kept back, because you left the group',
  price: 'Kept back: it costs less now',
  money: 'There isn’t enough in the wallet',
  final: 'Goes as soon as the payment is certain',
  service: 'Waits until payments can go out again',
};
export function paymentSays({ state, why, final }: Pick<Payment, 'state' | 'why' | 'final'>): string {
  if (why !== null) return WHY[why];
  const say: Record<Payment['state'], string> = {
    to_sign: 'Not signed',
    held: 'Kept back',
    planned: 'Signed for that day',
    sending: 'On its way',
    arrived: final ? 'Arrived' : 'Arrived, certain in a moment',
    paid: 'Arrived',
    stopping: 'Being taken back',
    stopped: 'Never left',
    missed: 'Never left',
    unclear: 'We can’t see it right now',
  };
  return say[state];
}
/** One sentence on where somebody stands with what they bought. */
export function standing(p: Purchase): string {
  const { every, seat } = p,
    group = seat === null ? null : (seat.title ?? 'the group'),
    until = p.paidUntil === null ? '' : when(p.paidUntil, every);
  switch (p.state) {
    case 'to_sign':
      return 'Nothing is signed yet.';
    case 'door':
      return `Signed. ${sum(p.amount)} leaves your wallet once you are in ${group ?? 'the group'}.`;
    case 'going':
      return `${sum(p.amount)} is on its way to ${who(p.leader.handle)}.`;
    case 'on':
      return p.kind === 'member'
        ? `You’re a member. Paid until ${until}.`
        : `${p.leader.handle === null ? 'The seller' : who(p.leader.handle)} has it.`;
    case 'short': {
      const out = p.outAt === null ? '' : ` You stay in until ${when(p.outAt, every)}.`;
      return `This ${every ?? 'month'} isn’t paid yet.${out}`;
    }
    case 'ends':
      return `Stopped. You stay in until ${until}, and nothing more is charged.`;
    case 'over':
      return p.kind === 'member' ? 'Your membership is over. Nothing more is charged.' : 'It wasn’t paid. Nothing left your wallet.';
    case 'unclear':
      return 'We can’t see the network right now, so we can’t say. Nothing is lost.';
  }
}
export const seatSays: Record<Seat['state'], string> = {
  link: 'The group’s bot waits for you',
  ask: 'Ask to join, and the bot lets you in',
  in: 'You’re in',
  out: 'Not in',
  left: 'You left',
  refused: 'Its leader has put you out',
};

/** Whoever pressed and never heard an answer presses again. What was signed by then is theirs already, and nobody signs more than they were shown. */
const signedIn = ({ payments }: Pick<Purchase, 'payments'>): readonly string[] =>
  payments.flatMap((p) => (p.state === 'to_sign' || p.state === 'missed' ? [] : [p.id]));
export const isBought = (purchase: Pick<Purchase, 'payments'>): boolean => signedIn(purchase).length > 0;
/** Something was signed that they haven't been shown yet. */
export const isAhead = (now: Pick<Purchase, 'payments'>, shown: Pick<Purchase, 'payments'>): boolean =>
  signedIn(now).some((id) => !signedIn(shown).includes(id));
