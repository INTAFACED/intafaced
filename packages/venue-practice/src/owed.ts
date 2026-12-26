import { add, max, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { atLeastZero, closeOwn, type AccountState, type OwedFunding } from './account.js';

const MONEY_UNIT = parseAmount('0.000001');
const toMoney = (a: Amount): Amount => (a / MONEY_UNIT) * MONEY_UNIT;

/** The published rate of that hour, and the price its size is counted at. */
export interface HourTerms {
  readonly rate: Amount;
  readonly price: Amount;
}

/** What of an account an owed hour touches. */
type Owing = Pick<AccountState, 'cash' | 'positions' | 'owed' | 'sinceOwed'>;

export interface SettledHour {
  /** What the hour came to. It depends on the hour alone, never on the moment it is paid. */
  readonly amount: Amount;
  /**
   * What of it, from which moment on, no longer reached the account: that part of the position had lost all of its own money by then, or
   * the account was emptied. Above zero it was covered, below zero it went with what was taken.
   */
  readonly rest: readonly { readonly fromMs: number; readonly amount: Amount }[];
}

function comesTo({ size, own }: OwedFunding, { rate, price }: HourTerms): Amount {
  const due = toMoney(-mul(mul(size, price), rate));
  // External: funding on isolated margin takes no more than the position has (`margin + unrealised`).
  return own ? max(due, -toMoney(atLeastZero(add(own.margin, sub(mul(own.size, own.mark ?? price), own.cost))))) : due;
}

/**
 * Pays one owed hour as if it had been paid the moment the hour struck, whatever has happened since. The hour's own amount rests on what was
 * written down then. Adding and taking money are the same before and after it, so only what has a floor is worked out again: each part of an
 * isolated position that was closed meanwhile, with and without the payment, and each time the account was emptied. What a later owed hour of
 * this position wrote down then gets the payment too, so it doesn't matter which of them is paid first unless a floor is met by both.
 */
export function settleOwed(s: Owing, owed: OwedFunding, terms: HourTerms): SettledHour {
  const { symbol, hour, own } = owed;
  const amount = comesTo(owed, terms);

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
 * showing until the published rate is there. An hour of which nothing is known yet isn't counted, and neither is a later one of that market:
 * what an isolated position has left for it isn't known then.
 */
export function withOwed(s: AccountState, termsOf: (owed: OwedFunding) => HourTerms | null): AccountState {
  if (s.owed.length === 0) return s;
  const byMarket = new Map<string, { readonly owed: OwedFunding[]; readonly terms: HourTerms[] }>();
  const left: OwedFunding[] = [];
  const unknown = new Set<string>();
  for (const owed of s.owed) {
    const terms = unknown.has(owed.symbol) ? null : termsOf(owed);
    if (terms === null) {
      unknown.add(owed.symbol);
      left.push(owed);
      continue;
    }
    const hours = byMarket.get(owed.symbol) ?? { owed: [], terms: [] };
    byMarket.set(owed.symbol, hours);
    hours.owed.push(owed);
    hours.terms.push(terms);
  }
  if (byMarket.size === 0) return s;
  let { cash } = s;
  const positions = new Map(s.positions);
  // The hours of one market change nothing that those of another rest on. An account with 175 positions is asked for this at every price.
  for (const [symbol, { owed, terms }] of byMarket) {
    const p = s.positions.get(symbol);
    const own = p && { ...p };
    const one: Owing = { cash: ZERO, positions: new Map(own && [[symbol, own]]), owed, sinceOwed: s.sinceOwed };
    for (const each of terms) {
      const [next] = one.owed;
      if (next) settleOwed(one, next, each);
    }
    cash = add(cash, one.cash);
    if (own) positions.set(symbol, own);
  }
  return { ...s, cash, positions, owed: left };
}
