import { add, max, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { atLeastZero, closeOwn, type AccountState, type OwedFunding } from './account.js';

const MONEY_UNIT = parseAmount('0.000001');
const toMoney = (a: Amount): Amount => (a / MONEY_UNIT) * MONEY_UNIT;

/** The published rate of that hour, and the price its size is counted at. */
export interface HourTerms {
  readonly rate: Amount;
  readonly price: Amount;
}

export interface SettledHour {
  /** What the hour came to. It depends on the hour alone, never on the moment it is paid. */
  readonly amount: Amount;
  /**
   * What of it, from which moment on, no longer reached the account: that part of the position had lost all of its own money by then, or
   * the account was emptied. Above zero it was covered, below zero it went with what was taken.
   */
  readonly rest: readonly { readonly fromMs: number; readonly amount: Amount }[];
}

/**
 * Pays one owed hour as if it had been paid the moment the hour struck, whatever has happened since. The hour's own amount rests on what was
 * written down then. Adding and taking money are the same before and after it, so only what has a floor is worked out again: each part of an
 * isolated position that was closed meanwhile, with and without the payment, and each time the account was emptied. What a later owed hour of
 * this position wrote down then gets the payment too, so it doesn't matter which of them is paid first unless a floor is met by both.
 */
export function settleOwed(s: AccountState, owed: OwedFunding, { rate, price }: HourTerms): SettledHour {
  const { symbol, hour } = owed;
  const due = toMoney(-mul(mul(owed.size, price), rate));
  const { own } = owed;
  const has = own && toMoney(atLeastZero(add(own.margin, sub(mul(owed.size, own.mark ?? price), own.cost))));
  // External: funding on isolated margin takes no more than the position has (`margin + unrealised`).
  const amount = has === null ? due : max(due, -has);

  let inMargin = own ? amount : ZERO;
  let inCash = own ? ZERO : amount;
  const rest: { fromMs: number; amount: Amount }[] = [];
  const lateHours = new Map<number, Amount>();
  const since = s.sinceOwed.map((step, at) => {
    if (at < owed.after) return step;
    lateHours.set(at, inMargin);
    const before = add(inMargin, inCash);
    let now = step;
    if (step.is === 'emptied') inCash = ZERO;
    else if (step.symbol === symbol) {
      const part = { ...step.part, margin: add(step.part.margin, inMargin) };
      const [without, withIt] = [closeOwn(step.part), closeOwn(part)];
      // Whatever came back of a position the exchange took over went with it.
      if (!step.taken) inCash = add(inCash, sub(withIt.back, without.back));
      inMargin = sub(withIt.stays, without.stays);
      now = { ...step, part };
    }
    const lost = sub(add(inMargin, inCash), before);
    if (lost !== ZERO) rest.push({ fromMs: step.atMs, amount: lost });
    return now;
  });
  lateHours.set(s.sinceOwed.length, inMargin);

  s.sinceOwed = since;
  s.owed = s.owed.flatMap((other) => {
    if (other === owed) return [];
    if (other.symbol !== symbol || other.hour < hour || !other.own) return [other];
    return [{ ...other, own: { ...other.own, margin: add(other.own.margin, lateHours.get(other.after) ?? ZERO) } }];
  });
  if (inMargin !== ZERO) {
    const p = s.positions.get(symbol);
    if (!p) throw new Error(`the funding of ${symbol} belongs to a position that is gone`);
    p.margin = add(p.margin, inMargin);
  }
  s.cash = add(s.cash, inCash);
  if (s.owed.length === 0) s.sinceOwed = [];
  return { amount, rest };
}

/**
 * The account with its owed hours counted in, so that nobody trades with or takes out what they owe. Nothing is written: it is for deciding and
 * showing until the published rate is there. An hour of which nothing is known yet isn't counted.
 */
export function withOwed(s: AccountState, termsOf: (owed: OwedFunding) => HourTerms | null): AccountState {
  if (s.owed.length === 0) return s;
  const known = s.owed.flatMap((owed) => termsOf(owed) ?? []).length;
  if (known === 0) return s;
  const counted = { ...s, positions: new Map([...s.positions].map(([symbol, p]) => [symbol, { ...p }])) };
  let left = s.owed.length;
  let at = 0;
  while (left > 0) {
    const owed = counted.owed[at];
    const terms = owed && termsOf(owed);
    if (owed && terms) settleOwed(counted, owed, terms);
    else at += 1;
    left -= 1;
  }
  return counted;
}
