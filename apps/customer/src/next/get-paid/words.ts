/** The words of what is sold by a link, the same for whoever sells it and whoever buys it. */
import type { Came, Every, Page, Payment, Purchase, Seat } from '@intafaced/get-paid-contract';
import { formatAmount, mul, parseAmount, sum as add } from '@intafaced/money-math';
import { clockTime, dayDate } from '../../shared/time';
import { ENGLISH, type Plain, type Speech } from '../speech/speech';
import { sum, sumInCents } from './sum';

export { sum, sumInCents };

/** So many payments of this much, to the last unit. */
export const times = (amount: string, count: number): string => formatAmount(mul(parseAmount(amount), parseAmount(String(count))));
/** All of these together. */
export const total = (amounts: readonly string[]): string => formatAmount(add(amounts.map(parseAmount)));
export const PER: Record<Every, string> = { month: 'a month', week: 'a week', minute: 'a minute' };
export const NEXT: Record<Every, string> = { month: 'the next month', week: 'the next week', minute: 'the next minute' };
/** Behind a price: ", first 7 days free". */
export const firstFree = (days: number): string => (days === 0 ? '' : days === 1 ? ', first day free' : `, first ${days} days free`);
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
export const who = (handle: string | null, { say }: Speech = ENGLISH): string =>
  handle === null ? say('the seller') : `@${handle.replace(/^@/, '')}`;

const WHY: Record<NonNullable<Payment['why']>, Plain> = {
  seat: 'Charged on joining',
  door: 'On hold: the group’s bot isn’t working',
  left: 'On hold: you left the group',
  price: 'On hold: the price dropped',
  money: 'Insufficient funds',
  final: 'Sent once the payment is confirmed',
  service: 'On hold until payments resume',
  paused: 'On hold until the account can be checked',
  sent: 'Sent just before the cancellation. May still arrive',
  ours: 'Not charged. We missed the date, so this one is free',
  stray: 'Sent without a purchase',
  funds: 'Awaiting funds',
  frozen: 'Not paid: the account was frozen',
  yours: 'Waiting for the wallet to send it',
};
/** Signed for a later day, and nobody has agreed to it yet. */
const isUnchecked = ({ state, why }: Pick<Payment, 'state' | 'why'>): boolean => state === 'planned' && why === 'paused';
/** All of it still waits for a yes. Nothing is frozen, so it isn't called paused. */
export const isChecking = ({ state, payments }: Pick<Purchase, 'state' | 'payments'>): boolean =>
  state === 'paused' && payments.some(isUnchecked);
/** It is in a block. Nothing that is built on it goes before the network can't take it back any more, and this is the one line that says so. */
export const MAY_BE_UNDONE = 'For a few more minutes the network could still undo it.';
/** Nobody is paying, and nobody can: the refused payment could still be used until then. Both tills say it. */
export const REFUSED = 'Payment refused. Nobody can pay this code before {time}. Cancel it and show a new one.';
/** What a list calls money that is there and not final yet. The sale itself says "Received" (`thereSays`), so no list has another word for it. */
export const THERE_IN_LIST = 'received';
/** What went back of a payment. `arrived`: whoever paid has it, and the network could still undo that. The sale and every list ask here. */
export const refundIs = ({
  back,
  backComing,
  backAt,
}: Pick<Payment, 'back' | 'backComing' | 'backAt'>): 'none' | 'going' | 'arrived' | 'there' =>
  parseAmount(backComing) > 0n ? 'going' : parseAmount(back) === 0n ? 'none' : backAt === null ? 'arrived' : 'there';
/**
 * To the shop, of money that is back and not final yet. Somebody can pay with a card that isn't theirs, and then it went to the card's owner. The shop
 * isn't told that, so this is true of every way to pay and names nobody. Both tills say it.
 */
export const BACK_THERE = '{amount} went back to the card or wallet that paid. For a few more minutes the network could still undo it.';
export const BACK_THERE_IN_LIST = '{amount} back where it was paid from';
/** A wallet they brought sends a refund by itself once it gets its yes there, whatever page is open here by then. */
export const mayAskSays = (wallet: string, { say }: Pick<Speech, 'say'> = ENGLISH): string =>
  say('{wallet} may still ask to send this refund. To stop it, reject it there.', { wallet });
/** To whoever gives back, while it hasn't left. `byItself`: their own wallet sends it from this page, and nobody has to press again. */
export const waitsSays = (
  { amount, short }: { readonly amount: string; readonly short?: true | undefined },
  {
    came: { final, finalAt, ownBack },
    byItself,
  }: { readonly came: Pick<Came, 'final' | 'finalAt' | 'ownBack'>; readonly byItself: boolean },
  { say, money }: Speech = ENGLISH,
): string => {
  const of = { amount: money(sumInCents(amount)) };
  if (short) return say('Your wallet has less than your refund of {amount}. It leaves by itself once the money is there.', of);
  const at = finalAt === undefined ? null : { ...of, time: clockTime(finalAt) };
  // We take it to the network, whether or not the app is open then.
  if (!ownBack)
    return final
      ? say('Your refund of {amount} is approved and leaves by itself in a moment.', of)
      : at
        ? say('Your refund of {amount} leaves by itself around {time}, once the payment is confirmed. Keep the money there until then.', at)
        : say(
            'Your refund of {amount} leaves by itself in a few minutes, once the payment is confirmed. Keep the money there until then.',
            of,
          );
  if (at === null)
    return byItself
      ? say('Your refund of {amount} leaves by itself in a few minutes, once the payment is confirmed. Keep the app open.', of)
      : say('Your refund of {amount} is approved. You can send it in a few minutes, once the payment is confirmed.', of);
  return byItself
    ? say('Your refund of {amount} leaves by itself around {time}, once the payment is confirmed. Keep the app open.', at)
    : say('Your refund of {amount} is approved. You can send it around {time}, once the payment is confirmed.', at);
};
/** To whoever paid: what its seller has agreed to give back and hasn't sent. Never said to be back, or to have left. Null: nothing. */
export const agreedSays = (
  { backAgreed, backByUs, final, finalAt }: Pick<Payment, 'backAgreed' | 'backByUs' | 'final' | 'finalAt'>,
  { say, money }: Speech = ENGLISH,
): string | null => {
  if (backAgreed === undefined) return null;
  const of = { amount: money(sumInCents(backAgreed)) };
  // Where the seller's app sends it, their side reads the same of it, so that neither waits for the other.
  if (final)
    return backByUs
      ? say('You get {amount} back. It leaves by itself in a moment.', of)
      : say('You get {amount} back. It’s sent from the seller’s app, which has to be open. You have it seconds later.', of);
  return finalAt === undefined
    ? say(
        'You get {amount} back. It leaves in a few minutes, once your payment is confirmed. Until then the seller can still cancel it.',
        of,
      )
    : say('You get {amount} back. It leaves around {time}, once your payment is confirmed. Until then the seller can still cancel it.', {
        ...of,
        time: clockTime(finalAt),
      });
};
/** They were told that it is paid, and it isn't any more. `again`: it is being sent once more, and whoever pays again would pay twice. */
export const undoneSays = (again: boolean) =>
  again
    ? 'The network took this payment back, so it isn’t paid. It’s being sent again: don’t pay twice.'
    : 'The network took this payment back, so it isn’t paid.';
export const isAgain = ({ undone, state }: Pick<Payment, 'undone' | 'state'>): boolean =>
  undone === true && !['stopped', 'missed', 'stopping', 'to_sign'].includes(state);
export function paymentSays({ state, why }: Pick<Payment, 'state' | 'why'>, { say }: Speech = ENGLISH): string {
  if (isUnchecked({ state, why })) return say('Check in progress. Nothing is charged before it’s done');
  if (why !== null) return say(WHY[why]);
  const is: Record<Payment['state'], Plain> = {
    to_sign: 'Not authorized',
    held: 'On hold',
    planned: 'Scheduled',
    sending: 'Sending',
    arrived: 'Received',
    paid: 'Paid',
    stopping: 'Canceling',
    stopped: 'Canceled, not charged',
    missed: 'Not charged',
    unclear: 'Status can’t be read right now',
  };
  return say(is[state]);
}
/** What the next one does on its day. While nobody has agreed to it, or it costs less than they signed, it isn't said to go. */
export function nextSays(
  { asks, payments }: Pick<Purchase, 'asks'> & { readonly payments: readonly Pick<Payment, 'state' | 'why'>[] },
  speech: Speech = ENGLISH,
): string {
  if (asks === 'cheaper') return speech.say('Charged once you authorize the lower price');
  const waits = payments.find(isUnchecked);
  return waits ? paymentSays(waits, speech) : speech.say('Charged automatically');
}
/** The wallet had enough when they signed, and hasn't any more: the same money was spent on something else first. */
export const isShort = ({ why }: Pick<Payment, 'why'>): boolean => why === 'money';
/** It was on its way when they stopped, and nobody can call it back: only the network knows whether it still arrives. */
const outBefore = ({ payments }: Pick<Purchase, 'payments'>, { say, money }: Speech): string | null => {
  const out = payments.filter(({ why }) => why === 'sent');
  return out.length === 0
    ? null
    : say('{amount} was sent just before you canceled and may still arrive.', { amount: money(sum(total(out.map((p) => p.amount)))) });
};
/** What the first payment of a kept place costs them, and when. They read it before they sign anything. */
export function firstOf({ payments: [first], amount, seat }: Pick<Purchase, 'payments' | 'amount' | 'seat'>, now = Date.now()): string {
  if (first === undefined) return '';
  return Date.parse(first.startsAt) > now + 60_000
    ? `Your membership is paid until ${when(first.startsAt)}. The first ${sum(amount)} is charged that day, and nothing before it.`
    : `Your paid period has ended. The first ${sum(amount)} is charged ${seat === null ? 'now' : 'when you join'}.`;
}
/** Their link says free days, and they had those by another purchase. */
export const freeUsed = (amount: string): string =>
  `You’ve already used your free trial. The first ${sum(amount)} is due now. Nothing was signed. Review the charge before confirming.`;
export const INVITE_USED = 'This link was already used, or the seller made you a new one. Ask them for it. Nothing was charged.';
/** Something of it has come. In their free days somebody is a member and has paid nothing yet. */
export const hasPaid = ({ payments }: { readonly payments: readonly Pick<Payment, 'state' | 'why'>[] }): boolean =>
  payments.some(({ state, why }) => (state === 'arrived' || state === 'paid') && why !== 'stray');
/** Above the button of a thing that is bought once, for whoever has bought it: nobody pays a second time because they forgot, or didn't see it go. */
export function boughtBefore({ amount, payments }: Pick<Purchase, 'amount' | 'payments'>): string {
  const at = payments.find(({ paidAt }) => paidAt !== null)?.paidAt ?? null;
  return at === null ? `Your payment of ${sum(amount)} for this is still open.` : `You already paid for this: ${sum(amount)}, ${when(at)}.`;
}
/** It came for a sale that somebody else had paid, for one that was over, or without a yes here: it bought nothing, and its seller can give it back. */
export const extraOf = ({ state, payments }: Pick<Purchase, 'state' | 'payments'>): Payment | undefined =>
  state === 'over' || state === 'to_sign' ? payments.find(({ why }) => why === 'stray') : undefined;
/** All of what they paid once is back in their wallet. */
export const isAllBack = ({ kind, payments: [one] }: Pick<Purchase, 'kind' | 'payments'>): boolean =>
  kind !== 'member' && one !== undefined && one.amount === one.back;
/** One sentence on where somebody stands with what they bought. */
export function standing(p: Purchase, speech: Speech = ENGLISH): string {
  const { every, seat } = p,
    { say, money } = speech,
    sent = outBefore(p, speech),
    group = seat === null ? null : (seat.title ?? 'the group'),
    until = p.paidUntil === null ? '' : when(p.paidUntil, every),
    agreed = p.payments[0] && p.kind !== 'member' ? agreedSays(p.payments[0], speech) : null,
    undone =
      p.kind !== 'member' && ['going', 'over'].includes(p.state) ? p.payments.find((one) => one.undone && one.state !== 'held') : undefined;
  if (undone) return say(undoneSays(isAgain(undone)));
  const extra = extraOf(p);
  if (extra)
    return extra.back === '0'
      ? say('{amount} arrived, but it bought nothing. {name} sees it and can send it back to your wallet.', {
          amount: money(sum(extra.amount)),
          name: p.leader.handle === null ? say('The seller') : who(p.leader.handle),
        })
      : say('{amount} is back in the wallet you paid with.', { amount: money(sum(extra.back)) });
  // Only a membership lasts, so none of its words are said of anything else.
  if (p.kind === 'sale' && ['short', 'ends', 'door', 'to_fund'].includes(p.state)) return say('This payment isn’t paid yet.');
  // What a freeze keeps back isn't on its way.
  switch (p.state === 'going' && p.payments.some(({ state, why }) => state === 'held' && why === 'paused') ? 'paused' : p.state) {
    case 'to_sign':
      return p.refused && speech.lang === 'en' ? p.refused : say('No payment authorized yet.');
    case 'to_fund':
      return `Paid automatically once ${sum(p.amount)} arrives.`;
    case 'door':
      return `Authorized. ${sum(p.amount)} is charged once you join ${group ?? 'the group'}.`;
    case 'going':
      return p.payments.some(isShort)
        ? say('Your wallet has less than {amount}, so this payment is waiting. Add funds, and it’s charged automatically.', {
            amount: money(sum(p.amount)),
          })
        : say('Sending {amount} to {name}.', { amount: money(sum(p.amount)), name: who(p.leader.handle, speech) });
    case 'on':
      if (p.kind === 'member' && !hasPaid(p) && p.next !== null && p.asks === 'cheaper')
        return `Membership active. The price dropped to ${sum(p.amount)}. Authorize it before ${when(p.next.at, every)}, or your membership ends after that day.`;
      if (p.kind === 'member' && !hasPaid(p) && p.next !== null)
        return `Membership active. The first payment is on ${when(p.next.at, every)}, and nothing before it.`;
      if (isAllBack(p))
        return say('{amount} is back in the wallet you paid with.', { amount: money(sum(p.payments[0]?.back ?? p.amount)) });
      return p.kind === 'member'
        ? `Membership active. Paid until ${until}${p.payments.some(({ state, final }) => state === 'arrived' && !final) ? `. ${MAY_BE_UNDONE}` : '.'}`
        : say('{name} received it.', { name: p.leader.handle === null ? say('The seller') : who(p.leader.handle) }) +
            (agreed ? ` ${agreed}` : p.payments[0]?.final === false ? ` ${say(MAY_BE_UNDONE)}` : '');
    case 'short': {
      const out = p.outAt === null || (seat !== null && seat.state !== 'in') ? '' : ` You have access until ${when(p.outAt, every)}.`;
      if (p.asks === 'cheaper') return `The price dropped to ${sum(p.amount)}. Nothing is charged until you authorize it.${out}`;
      if (p.asks === 'skipped')
        return `This ${every ?? 'month'} isn’t paid: your account was frozen when it was due. It won’t be charged automatically.${out}`;
      return `This ${every ?? 'month'} isn’t paid yet.${out}`;
    }
    case 'paused': {
      if (isChecking(p)) return say('Authorized, check in progress. Nothing is charged before it’s done.');
      if (p.outAt === null && !p.payments.some(({ why }) => why === 'door'))
        return say(
          'We can’t check your account right now, so nothing is charged. It may still be charged once we can, unless your account was frozen in the meantime.',
        );
      if (p.payments.some(({ why }) => why === 'door'))
        return 'The group’s chat isn’t responding, so nothing is charged. You keep your access.';
      // It never goes after their place ends, nor after a freeze: neither may read as a promise.
      const then =
        p.outAt === null
          ? 'It may still be charged once we can, unless your account was frozen in the meantime.'
          : `You have access until ${when(p.outAt, every)}. The payment is charged only if we can check before then and your account wasn’t frozen in the meantime.`;
      return `We can’t check your account right now, so nothing is charged. ${then}`;
    }
    case 'ends':
      return sent === null
        ? `Canceled. You have access until ${until}. Nothing more is charged.`
        : `Canceled. You have access until ${until}. ${sent} Nothing after it is charged.`;
    case 'over': {
      if (sent !== null) return `${say('Canceled')}. ${sent} ${say('Nothing after it is charged.')}`;
      if (!hasPaid(p) && p.payments.some(({ why }) => why === 'frozen'))
        return p.address
          ? 'Not paid: your account was frozen. Open the link again if you still want it.'
          : say('Not paid: your account was frozen. Nothing left your wallet. Open the link again if you still want it.');
      return p.kind === 'member'
        ? 'Membership ended. Nothing more is charged.'
        : p.address
          ? 'Not paid.'
          : say('Not paid. Nothing left your wallet.');
    }
    case 'unclear':
      return say('Payment status unknown. Wait for network confirmation before paying again.');
  }
}
/** Asked before somebody stops, so it must never read as if it had happened. */
export function askStop({ paidUntil, every, payments }: Pick<Purchase, 'paidUntil' | 'every' | 'payments'>): string {
  const going = payments.find((p) => p.state === 'sending'),
    first = going === undefined ? '' : ` ${sum(going.amount)} is already on its way and may still arrive.`;
  if (paidUntil === null)
    return going === undefined ? 'Cancel? Nothing is charged, and you lose your place.' : `Cancel?${first} Nothing after it is charged.`;
  return going === undefined
    ? `Cancel? Nothing more is charged, and you have access until ${when(paidUntil, every)}.`
    : `Cancel?${first} Nothing after it is charged, and you have access until ${when(paidUntil, every)}.`;
}
export const seatSays: Record<Seat['state'], string> = {
  link: 'The group is ready for you to join',
  ask: 'Request to join, and the bot lets you in',
  in: 'Joined',
  out: 'Not in the group',
  left: 'You left the group',
  refused: 'Removed by the seller',
};

/** Whoever pressed and never heard an answer presses again. What was signed by then is theirs already, and nobody signs more than they were shown. */
const signedIn = ({ payments }: Pick<Purchase, 'payments'>): readonly string[] =>
  payments.flatMap((p) => (p.state === 'to_sign' || p.state === 'missed' ? [] : [p.id]));
export const isBought = (purchase: Pick<Purchase, 'payments'>): boolean => signedIn(purchase).length > 0;
/** Something was signed that they haven't been shown yet. */
export const isAhead = (now: Pick<Purchase, 'payments'>, shown: Pick<Purchase, 'payments'>): boolean =>
  signedIn(now).some((id) => !signedIn(shown).includes(id));

/** Why a link takes nobody now, and what to do. */
export const SHUT: Record<NonNullable<Page['shut']>, readonly [Plain, Plain]> = {
  ended: ['This link has ended', 'Nobody is charged for it any more. Ask the sender for a new one.'],
  closed: ['Closed to new members', 'Current members keep their access. Ask the seller when it reopens.'],
  paid: ['Already paid', 'Nothing more is due.'],
  busy: ['Payment in progress', 'Someone is paying this now. If their payment fails, you can pay here.'],
  overdue: ['Payment link expired', 'Ask the sender for a new one.'],
  door: ['The group can’t accept members right now', 'Nobody is charged, and the seller knows. This page reopens automatically.'],
  service: ['Payments are paused right now', 'Nothing is charged. This page resumes automatically.'],
  paused: ['This link is paused', 'The seller takes no payments right now. Nothing is charged. This page resumes automatically.'],
  moved: ['This link is out of date', 'The seller is paid into another wallet now. Ask them for a new link.'],
};
/** Nearer than this no clock time is named: it is only about right, and the page looks again by itself. */
const A_MOMENT = 60_000;
/**
 * The same for one page, with the time from which the next one can pay where the service knows it (`opensAt`). Title and words. Only a payment that somebody
 * may still make is called in progress.
 */
export function shutSays(
  { shut, freeAt, busyUntil, opensAt }: Pick<Page, 'freeAt' | 'busyUntil' | 'opensAt'> & { readonly shut: NonNullable<Page['shut']> },
  { say, date }: Speech = ENGLISH,
  now = Date.now(),
): readonly [string, string] {
  const at = (time: string) => ({ time: date(when(time), time) }),
    [title, why] = SHUT[shut];
  if (shut !== 'busy') return [say(title), say(why)];
  if (freeAt) return [say('Not paid yet'), say('Nobody paid this. You can pay it here from {time}.', at(freeAt))];
  if (busyUntil)
    return [
      say(title),
      !opensAt
        ? say('Someone approved this and hasn’t sent it yet.')
        : say('Someone approved this and hasn’t sent it yet. If nothing comes, you can pay here from about {time}.', at(opensAt)),
    ];
  if (!opensAt) return [say(title), say(why)];
  return [
    say('Not paid yet'),
    Date.parse(opensAt) - now < A_MOMENT
      ? say('An approved payment didn’t arrive in time. This link opens again in a moment.')
      : say('An approved payment didn’t arrive in time. You can pay here from about {time}.', at(opensAt)),
  ];
}
/**
 * They signed it, their own wallet had to send it, and the time for that is over (`stateOfPayment`). Until the network can't go back to before it, nobody
 * says that nothing left. `sends`: who hands it in on this page.
 */
export const isRunOut = ({ state, address, payments }: Pick<Purchase, 'state' | 'address' | 'payments'>, sends: Page['sends']): boolean =>
  sends === 'buyer' && address === null && state === 'over' && payments.some((p) => p.state === 'stopping' && p.why === null);
/** It was signed, and the network has said for good that none of it was taken. */
export const isNeverLeft = (bought: Pick<Purchase, 'payments'> | null): boolean =>
  bought !== null &&
  bought.payments.length > 0 &&
  bought.payments.every(({ state, final }) => final && (state === 'missed' || state === 'stopped'));
/** The most that can ever be taken by what is signed now. */
export const most = (page: Pick<Page, 'amount'>, months: number, { say, money }: Speech = ENGLISH): string =>
  months === 1
    ? say('At most {amount}, once.', { amount: money(sum(page.amount)) })
    : `At most ${sum(times(page.amount, months))} over ${months} payments`;
