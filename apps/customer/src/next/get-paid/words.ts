/** The words of what is sold by a link, the same for whoever sells it and whoever buys it. */
import type { Every, Page, Payment, Purchase, Seat } from '@intafaced/get-paid-contract';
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
/** Behind a price: ", the first 7 days free". */
export const firstFree = (days: number): string =>
  days === 0 ? '' : days === 1 ? ', the first day free' : `, the first ${days} days free`;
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
  paused: 'Waits until the account can be checked',
  sent: 'It went out just before the stop, and can still arrive',
  ours: 'Not charged. We couldn’t in time, so this one is free',
  stray: 'Sent without buying here, so it bought nothing',
  funds: 'Waits for your money',
  frozen: 'Not paid: the account was frozen',
};
/** Signed for a later day, and nobody has agreed to it yet. */
const isUnchecked = ({ state, why }: Pick<Payment, 'state' | 'why'>): boolean => state === 'planned' && why === 'paused';
/** All of it still waits for a yes. Nothing is frozen, so it isn't called paused. */
export const isChecking = ({ state, payments }: Pick<Purchase, 'state' | 'payments'>): boolean =>
  state === 'paused' && payments.some(isUnchecked);
export function paymentSays({ state, why, final }: Pick<Payment, 'state' | 'why' | 'final'>): string {
  if (isUnchecked({ state, why })) return 'Still being checked. Nothing leaves before that';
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
/** What the next one does on its day. While nobody has agreed to it, or it costs less than they signed, it isn't said to go. */
export function nextSays({
  asks,
  payments,
}: Pick<Purchase, 'asks'> & { readonly payments: readonly Pick<Payment, 'state' | 'why' | 'final'>[] }): string {
  if (asks === 'cheaper') return 'Goes once you have signed the lower price';
  const waits = payments.find(isUnchecked);
  return waits ? paymentSays(waits) : 'Goes by itself';
}
/** The wallet had enough when they signed, and hasn't any more: the same money was spent on something else first. */
export const isShort = ({ why }: Pick<Payment, 'why'>): boolean => why === 'money';
/** It was on its way when they stopped, and nobody can call it back: only the network knows whether it still arrives. */
const outBefore = ({ payments }: Pick<Purchase, 'payments'>): string | null => {
  const out = payments.filter(({ why }) => why === 'sent');
  return out.length === 0 ? null : `${sum(total(out.map((p) => p.amount)))} went out just before you stopped, and can still arrive.`;
};
/** What the first payment of a kept place costs them, and when. They read it before they sign anything. */
export function firstOf({ payments: [first], amount, seat }: Pick<Purchase, 'payments' | 'amount' | 'seat'>, now = Date.now()): string {
  if (first === undefined) return '';
  return Date.parse(first.startsAt) > now + 60_000
    ? `You have paid until ${when(first.startsAt)}. The first ${sum(amount)} leaves your wallet on that day, and nothing before it.`
    : `The time that you had paid for is over, so the first ${sum(amount)} leaves your wallet ${seat === null ? 'now' : 'once you are in'}.`;
}
/** Their link says free days, and they had those by another purchase. */
export const freeUsed = (amount: string): string =>
  `You had your free days here already, so the first ${sum(amount)} goes now. Look at it once more and press again. Nothing was signed.`;
export const INVITE_USED =
  'Somebody has signed with this link already, or your leader has made you a new one. Ask them for it. Nothing was charged.';
/** Something of it has come. In their free days somebody is a member and has paid nothing yet. */
export const hasPaid = ({ payments }: { readonly payments: readonly Pick<Payment, 'state' | 'why'>[] }): boolean =>
  payments.some(({ state, why }) => (state === 'arrived' || state === 'paid') && why !== 'stray');
/** One sentence on where somebody stands with what they bought. */
export function standing(p: Purchase): string {
  const { every, seat } = p,
    sent = outBefore(p),
    group = seat === null ? null : (seat.title ?? 'the group'),
    until = p.paidUntil === null ? '' : when(p.paidUntil, every);
  // What a freeze keeps back isn't on its way.
  switch (p.state === 'going' && p.payments.some(({ state, why }) => state === 'held' && why === 'paused') ? 'paused' : p.state) {
    case 'to_sign':
      return p.refused ?? 'Nothing is signed yet.';
    case 'to_fund':
      return `It goes by itself once ${sum(p.amount)} is there.`;
    case 'door':
      return `Signed. ${sum(p.amount)} ${p.address ? 'goes' : 'leaves your wallet'} once you are in ${group ?? 'the group'}.`;
    case 'going':
      return p.payments.some(isShort)
        ? `This hasn’t gone. The wallet hasn’t got ${sum(p.amount)} any more: something else was paid from it first. Put it back, and it goes by itself.`
        : `${sum(p.amount)} is on its way to ${who(p.leader.handle)}.`;
    case 'on':
      if (p.kind === 'member' && !hasPaid(p) && p.next !== null && p.asks === 'cheaper')
        return `You’re a member. It costs less now, ${sum(p.amount)}. Sign the lower price before ${when(p.next.at, every)}, or your place ends after that day.`;
      if (p.kind === 'member' && !hasPaid(p) && p.next !== null)
        return `You’re a member. The first payment goes on ${when(p.next.at, every)}, and nothing before it.`;
      return p.kind === 'member'
        ? `You’re a member. Paid until ${until}${p.payments.some(({ state, final }) => state === 'arrived' && !final) ? ', and certain in a moment' : ''}.`
        : p.payments[0]?.final === false
          ? `It has reached ${who(p.leader.handle)}, and is certain in a moment.`
          : `${p.leader.handle === null ? 'The seller' : who(p.leader.handle)} has it.`;
    case 'short': {
      const out = p.outAt === null || (seat !== null && seat.state !== 'in') ? '' : ` You stay in until ${when(p.outAt, every)}.`;
      if (p.asks === 'cheaper') return `It costs less now, ${sum(p.amount)}. Nothing goes until you have signed the lower price.${out}`;
      if (p.asks === 'skipped')
        return `This ${every ?? 'month'} isn’t paid, because your account was frozen when it was due. It doesn’t go by itself any more.${out}`;
      return `This ${every ?? 'month'} isn’t paid yet.${out}`;
    }
    case 'paused': {
      if (isChecking(p)) return 'You have signed, and it is still being checked. Nothing leaves your wallet before that.';
      if (p.payments.some(({ why }) => why === 'door'))
        return 'The group’s chat doesn’t answer us right now, so nothing is charged. You stay in.';
      // It never goes after their place ends, nor after a freeze: neither may read as a promise.
      const then =
        p.outAt === null
          ? 'It can still go by itself once we can, unless your account was frozen in the meantime.'
          : `You stay in until ${when(p.outAt, every)}. The payment goes by itself only if we can check before then and your account wasn’t frozen in the meantime.`;
      return `We can’t check your account right now, so nothing leaves your wallet. ${then}`;
    }
    case 'ends':
      return sent === null
        ? `Stopped. You stay in until ${until}, and nothing more is charged.`
        : `Stopped. You stay in until ${until}. ${sent} Nothing after it is charged.`;
    case 'over': {
      if (p.payments.some(({ why }) => why === 'stray'))
        return `This money came without your yes here, so it bought nothing. Ask ${who(p.leader.handle)} to give it back.`;
      if (sent !== null) return `Stopped. ${sent} Nothing after it is charged.`;
      if (!hasPaid(p) && p.payments.some(({ why }) => why === 'frozen'))
        return `It wasn’t paid, because your account was frozen. ${p.address ? '' : 'Nothing left your wallet. '}Open the link again if you still want it.`;
      return p.kind === 'member'
        ? 'Your membership is over. Nothing more is charged.'
        : p.address
          ? 'It wasn’t paid.'
          : 'It wasn’t paid. Nothing left your wallet.';
    }
    case 'unclear':
      return 'We can’t see the network right now, so we can’t say. Nothing is lost.';
  }
}
/** Asked before somebody stops, so it must never read as if it had happened. */
export function askStop({ paidUntil, every, payments }: Pick<Purchase, 'paidUntil' | 'every' | 'payments'>): string {
  const going = payments.find((p) => p.state === 'sending'),
    first = going === undefined ? '' : ` ${sum(going.amount)} is on its way at this moment and can still arrive.`;
  if (paidUntil === null)
    return going === undefined
      ? 'Stop it? Then nothing is charged, and your place is gone.'
      : `Stop it?${first} Nothing after it is charged.`;
  return going === undefined
    ? `Stop it? Then nothing more is charged, and you stay in until ${when(paidUntil, every)}.`
    : `Stop it?${first} Nothing after it is charged, and you stay in until ${when(paidUntil, every)}.`;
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

/** Why a link takes nobody now, and what to do. */
export const SHUT: Record<NonNullable<Page['shut']>, readonly [string, string]> = {
  ended: ['This has ended', 'Nobody pays for it any more. Ask whoever sent it whether there is a new one.'],
  closed: ['Nobody new is taken right now', 'Whoever is a member stays one. Ask the leader when it opens again.'],
  paid: ['This is paid', 'Nothing more is owed here.'],
  busy: ['Somebody is paying this right now', 'It is paid once. If theirs doesn’t arrive, it can be paid here again.'],
  overdue: ['The time to pay this has passed', 'Ask whoever sent it for a new one.'],
  door: ['The group can’t let anybody in right now', 'So nobody is charged. The leader knows. This page opens by itself once it works.'],
  service: ['Payments can’t go out right now', 'Nothing is charged. This page goes on by itself once they can.'],
};
/** The most that can ever be taken by what is signed now. */
export const most = (page: Pick<Page, 'amount'>, months: number): string =>
  months === 1 ? `At most ${sum(page.amount)}, once.` : `At most ${sum(times(page.amount, months))} over ${months} payments`;
