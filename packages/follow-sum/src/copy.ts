/**
 * A trader as they trade now, turned into what somebody who follows them should hold: the same rules as the sum over their past (`run.ts`), one trade
 * at a time. It says how much to hold and never how much to buy, so whoever asks twice, late or after a lost answer never ends up with more.
 *
 * What nobody can know closes a position and never opens one.
 */
import { abs, max, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { HARDLY } from './their-money.js';
import { ALL, type Fill, type Market, type Terms } from './types.js';
import { isTurn, joined, lessOf, LEVERAGE_MOST, sizeOf, wholeLots, type Part } from './run.js';

/** Why something the trader did isn't copied, or not all of it. */
export const WHY_NOT = ['before_you', 'too_small', 'limited', 'money_unknown', 'too_late', 'closed_here', 'missed', 'no_market'] as const;
export type WhyNot = (typeof WHY_NOT)[number];

/** What is known of one market of the trader. All of it can be written down and read again. */
export interface Copied {
  /** What the trader holds, below zero for a short. */
  readonly theirs: Amount;
  /** False: left alone until the trader is out of it. */
  readonly follows: boolean;
  /** What is held for one of theirs. Null: nothing. */
  readonly part: Part | null;
  /** By which part it was opened or added to last, and when that was. */
  readonly adds: (Part & { readonly atMs: number }) | null;
  /** The trader's trade that `want` answers: each one gets the next number. Zero: none yet. */
  readonly n: number;
  /** The number of the trade with which they opened what they hold. */
  readonly began: number;
  readonly atMs: number;
  readonly price: Amount;
  /** It got bigger with that trade, by so much of theirs that a part of it has to be worked out with the follower's money. */
  readonly grew: { readonly before: Amount; readonly theirMoney: Amount | null; readonly came: Amount } | null;
  /** What to hold since then. Null: not worked out yet. */
  readonly want: Amount | null;
  /** What was to be held after the last trade of theirs that was worked out before this one. Whoever holds less has lost it without the trader. */
  readonly meant: Amount;
  readonly why: WhyNot | null;
}

export interface Trade extends Pick<Fill, 'side' | 'price' | 'size' | 'before' | 'atMs'> {
  /** What stood behind their futures then. Null: nobody can say. */
  readonly theirMoney: Amount | null;
  /** What came to their money or left it since the last time they opened or added, when leaving counts like coming. */
  readonly came: Amount;
}

/** How it stands when somebody begins: what the trader holds already is left to them. */
export const begins = (theirs: Amount, atMs: number, price: Amount): Copied => ({
  theirs,
  follows: theirs === ZERO,
  part: null,
  adds: null,
  n: 0,
  began: 0,
  atMs,
  price,
  grew: null,
  want: ZERO,
  meant: ZERO,
  why: theirs === ZERO ? null : 'before_you',
});

const after = ({ side, size, before }: Pick<Trade, 'side' | 'size' | 'before'>): Amount => (side === 'buy' ? before + size : before - size);

/** The trader traded. `n`: the number of this trade, larger than every one before it. */
export function heard(one: Copied, trade: Trade, n: number): Copied {
  const theirs = after(trade);
  const { price, atMs, theirMoney, came } = trade;
  const now = { ...one, theirs, price, atMs, n, meant: one.want ?? one.meant };
  if (theirs === ZERO) return { ...now, follows: true, part: null, adds: null, grew: null, want: ZERO, why: null };
  // On the other side now: that is a new position, also for whoever came in the middle of the old one.
  if (trade.before === ZERO || isTurn(trade.before, theirs))
    return {
      ...now,
      follows: true,
      part: null,
      adds: null,
      grew: { before: ZERO, theirMoney, came },
      want: null,
      meant: ZERO,
      why: null,
      began: n,
    };
  if (!one.follows) return { ...now, want: ZERO };
  if (abs(theirs) <= abs(trade.before)) return { ...now, want: null };
  // Several trades between two questions: what they had before the first of them stays, and so does what the last one is a part of.
  return { ...now, grew: { before: one.grew?.before ?? trade.before, theirMoney, came }, want: null };
}

/** Nobody can say what the trader did in between. So the position somebody holds may not be the one the trader holds: it goes, and is left alone. */
export const missed = (one: Copied, theirs: Amount, { atMs, n }: { readonly atMs: number; readonly n: number }): Copied => ({
  ...one,
  theirs,
  follows: theirs === ZERO,
  part: null,
  adds: null,
  grew: null,
  want: ZERO,
  why: theirs === ZERO ? null : 'missed',
  atMs,
  n,
});

export interface Mine {
  /** What the follower holds of it now. */
  readonly held: Amount;
  /** What all of theirs is worth now. */
  readonly have: Amount;
  /** What of it is their own to open something with (`ownMoney`), and the dollars that `held` was opened for. */
  readonly own: Amount;
  readonly opened: Amount;
  /** The part of everything open that its own money still carries (`staysOf`). Left out: all of it. */
  readonly stays?: Amount;
  /** `worth`: the dollars each was opened for. */
  readonly others: readonly { readonly worth: Amount; readonly market: Market }[];
  /** Null: it can't be followed here. */
  readonly market: Market | null;
  /** What new stops may still take before a limit of the follower's. Null: there is no stop, or nobody said. */
  readonly left?: Amount | null;
  /** Whether an order that makes it bigger may still leave for the trader's last trade. */
  readonly mayOpen: boolean;
  /** The same for the trade with which they opened it or added to it last before that: whether somebody who never got in still may. */
  readonly mayStillJoin?: boolean;
  /** The newest trade of theirs in this market for which an opening left. Null: none ever did. Left out: nobody said, and then it counts as opened. */
  readonly openedFor?: number | null;
}

/** The copy's money no longer carries all that is open. So it holds less, and goes on with the trader by the part it has then. */
function fitting(one: Copied, { held, market, stays = SCALE }: Mine, terms: Pick<Terms, 'smallestOrder'>): Copied {
  if (stays >= SCALE || held === ZERO || market === null || one.want === null || one.theirs === ZERO) return one;
  const to = lessOf(held, stays, { market, price: one.price, terms });
  // Asked again before that order was through, or it holds less already.
  if (abs(to) >= abs(one.want) || isTurn(one.want, to)) return one;
  if (to === ZERO) return { ...one, follows: false, part: null, adds: null, want: ZERO, meant: ZERO, why: 'limited' };
  return { ...one, part: { money: abs(to), worth: abs(one.theirs) }, want: to, meant: to, why: 'limited' };
}

/** What to hold now. The same trade always gets the same answer, whatever prices do afterwards, unless the copy's money no longer carries it. */
export function decided(
  one: Copied,
  mine: Mine,
  terms: Pick<Terms, 'money' | 'share' | 'mostLeverage' | 'mostPerMarket' | 'smallestOrder' | 'stop' | 'appFeeBps'>,
): Copied {
  const { held, have, market } = mine;
  const leave = (why: WhyNot): Copied => ({ ...one, follows: false, part: null, adds: null, grew: null, want: ZERO, why });
  // Whoever was to send it can have been away right then. What was never there wasn't closed by anybody.
  const wasOpened = mine.openedFor === undefined || (mine.openedFor !== null && mine.openedFor >= one.began);
  // It was opened, and is gone without the trader: a stop took it, or its person. It isn't opened again behind their back.
  const isGone = one.want !== null && one.want !== ZERO && held === ZERO;
  if (isGone && !mine.mayOpen) return leave(wasOpened ? 'closed_here' : 'too_late');
  if (one.want !== null) return fitting(one, mine, terms);
  if (market === null) return leave('no_market');
  // They turned. What is held goes first, and only then is it known how much money is there and how much of it may still be lost.
  if (isTurn(held, one.theirs)) return mine.mayOpen ? one : leave('too_late');
  // It was there and is gone, and nobody asked between that and their next trade.
  if (one.part !== null && one.meant !== ZERO && held === ZERO) {
    if (wasOpened) return leave('closed_here');
    if (mine.mayStillJoin === false) return leave('too_late');
  }
  let { part, adds } = one;
  if (one.grew) {
    const { before, theirMoney, came } = one.grew;
    const isFirst = part === null;
    if (isFirst && !mine.mayOpen) return leave('too_late');
    // What they add after money came is a part of all they have then. What they held before stays the part it was.
    if (isFirst || (adds && theirMoney !== null && came * HARDLY > theirMoney)) {
      // Nobody holds that much with so little, and whoever opened a position had money: some came that nobody was told of.
      const least = mul(abs(one.theirs), one.price, 'ceil') / LEVERAGE_MOST;
      if (theirMoney === null || have <= ZERO) {
        if (isFirst) return leave('money_unknown');
      } else adds = { money: have * terms.share, worth: max(theirMoney, least) * SCALE, atMs: one.atMs };
    }
    if (isFirst) part = adds;
    else if (part && adds && adds.money * part.worth !== part.money * adds.worth) part = joined(part, adds, { before, after: one.theirs });
  }
  // Something of theirs that is smaller now, and nothing was held for it.
  if (part === null) return leave('too_late');
  const copied = wholeLots((one.theirs * part.money) / part.worth, market);
  const { to, isLimited, isTooSmall } = sizeOf(
    { held, to: copied, middle: one.price, market, opened: mine.opened },
    { have: () => (terms.stop ? mine.own : have), others: mine.others, left: () => mine.left ?? null, terms, counts: ALL },
  );
  const isBigger = abs(to) > abs(held) || isTurn(held, to);
  // Part of it is gone without the trader. That they make theirs smaller now is no reason to buy it back.
  const isLost = isBigger && one.grew === null && wasOpened && abs(held) < abs(one.meant);
  // Too late to add: what is there stays as it is. Whoever turned is closed all the same.
  const want = isLost ? held : isBigger && !mine.mayOpen ? (isTurn(held, to) ? ZERO : held) : to;
  const why = isLost
    ? 'closed_here'
    : want !== to
      ? 'too_late'
      : isLimited
        ? 'limited'
        : isTooSmall || (to === ZERO && copied === ZERO)
          ? 'too_small'
          : null;
  return { ...one, part: { money: part.money, worth: part.worth }, adds, grew: null, want, why };
}
