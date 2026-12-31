import type { TakeNo } from './door.js';
import type { MoneyPromise, Purse, Room, Terms } from './schemas.js';
import { toAmount, toInstant, toSeconds, toUnits } from './units.js';

/** THE ONE PLACE THAT DECIDES whether a promise can be taken. No network, no database and no clock: whoever asks brings what they saw. */

/** A promise as it is kept. */
export interface Kept {
  readonly room: Room;
  readonly userId: string;
  readonly wallet: string;
  readonly terms: Terms;
  /** Null: nothing of it is certain yet. */
  readonly end: 'final' | 'stopped' | 'ran_out' | 'never_signed' | null;
  /** The transfer, as long as its block stands. */
  readonly fact: { readonly id: string; readonly at: bigint; readonly block: bigint } | null;
  readonly takenAt: string;
}
/** What the network showed at one block. */
export interface Seen {
  readonly has: bigint;
  readonly block: bigint;
  /** The time of that block, in seconds. */
  readonly time: bigint;
}

/** A payment whose time begins within a minute counts already: the next block can take it. */
const SOON = 60n;
const counts = ({ validFrom }: Terms, time: bigint): boolean => validFrom === null || toSeconds(validFrom) <= time + SOON;
const released = ({ end }: Kept): boolean => end !== null && end !== 'final';
/** It can still leave, and what the wallet had at that block doesn't show it: it moved in no block, or in a later one. */
const stillToGo = (one: Kept, block: bigint): boolean => !released(one) && (one.fact === null ? one.end === null : one.fact.block > block);
const sum = (all: readonly bigint[]): bigint => all.reduce((a, b) => a + b, 0n);

/** What can still leave this wallet now and hasn't in what it had at that block. */
export const promisedNow = (kept: readonly Kept[], { block, time }: Pick<Seen, 'block' | 'time'>): bigint =>
  sum(kept.filter((one) => stillToGo(one, block) && counts(one.terms, time)).map(({ terms }) => toUnits(terms.amount)));

const sameTerms = (a: Terms, b: Terms): boolean =>
  toUnits(a.amount) === toUnits(b.amount) &&
  a.to === b.to &&
  a.toUser === b.toUser &&
  a.nonce === b.nonce &&
  (a.validFrom === null ? null : toSeconds(a.validFrom)) === (b.validFrom === null ? null : toSeconds(b.validFrom)) &&
  toSeconds(a.diesAt) === toSeconds(b.diesAt) &&
  a.refunds === b.refunds;

/** The same business with the same terms is the same promise. Its words don't count: somebody can have another name by now. */
export function clash(kept: Kept | undefined, asked: { userId: string; wallet: string; terms: Terms }): TakeNo | null {
  if (kept === undefined) return null;
  return kept.userId === asked.userId && kept.wallet === asked.wallet && sameTerms(kept.terms, asked.terms) ? null : 'money.key_used';
}

export interface Asked {
  readonly room: Room;
  readonly userId: string;
  readonly wallet: string;
  readonly takes: readonly Terms[];
  /** Every promise of this wallet that isn't certain, or whose transfer is newer than the block of `seen`. */
  readonly open: readonly Kept[];
  /** Whatever stands under one of these keys in this part of the app already, over or not. */
  readonly known: readonly Kept[];
  /** Whatever stands under one of these numbers of this wallet already, in any part of the app. */
  readonly numbers: readonly Kept[];
  /** For each key that something here gives back: that payment, and all that was given back of it before. */
  readonly refunded: ReadonlyMap<string, { readonly paid: Kept; readonly back: readonly Kept[] }>;
  readonly seen: Seen;
}
/** `fresh`: the ones to write down. Those that stand already aren't among them. */
export function decide(asked: Asked): { readonly fresh: readonly Terms[] } | { readonly no: TakeNo } {
  const { room, userId, wallet, takes, open, known, numbers, refunded, seen } = asked;
  const fresh: Terms[] = [];
  const back = new Map<string, bigint>();
  for (const terms of takes) {
    const same = known.find((one) => one.terms.key === terms.key);
    const no = clash(same, { userId, wallet, terms });
    if (no !== null) return { no };
    if (same !== undefined) {
      if (released(same)) return { no: 'money.over' };
      continue;
    }
    if (numbers.some((one) => one.terms.nonce === terms.nonce && !(one.room === room && one.terms.key === terms.key)))
      return { no: 'money.number_used' };
    if (toSeconds(terms.diesAt) <= seen.time) return { no: 'money.over' };
    if (terms.refunds !== null) {
      const of = refunded.get(terms.refunds);
      if (of === undefined || of.paid.fact === null || of.paid.terms.to !== wallet || of.paid.wallet === wallet)
        return { no: 'money.refund_unknown' };
      const before = back.get(terms.refunds) ?? sum(of.back.filter((one) => !released(one)).map((one) => toUnits(one.terms.amount)));
      const all = before + toUnits(terms.amount);
      if (all > toUnits(of.paid.terms.amount)) return { no: 'money.refund_too_much' };
      back.set(terms.refunds, all);
    }
    fresh.push(terms);
  }
  const now = sum(fresh.filter((terms) => counts(terms, seen.time)).map((terms) => toUnits(terms.amount)));
  // What only goes on a later day is agreed to whatever the wallet has today.
  if (now > 0n && seen.has - promisedNow(open, seen) < now) return { no: 'money.not_enough' };
  return { fresh };
}

export function promiseOf(one: Kept, time: bigint): MoneyPromise {
  const { room, userId, wallet, terms, end, fact, takenAt } = one;
  const over = end !== null && end !== 'final';
  return {
    room,
    userId,
    wallet,
    ...terms,
    state: over ? 'released' : end === 'final' ? 'final' : fact !== null ? 'arrived' : counts(terms, time) ? 'taken' : 'later',
    why: over ? end : null,
    fact: fact === null || over ? null : { id: fact.id, at: toInstant(fact.at) },
    takenAt,
  };
}

export const UNSEEN_PURSE: Purse = { asOf: null, has: null, promised: null, free: null, later: [] };
export function purseOf(open: readonly Kept[], seen: Seen): Purse {
  const promised = promisedNow(open, seen);
  const later = open
    .filter((one) => stillToGo(one, seen.block) && !counts(one.terms, seen.time))
    .flatMap(({ terms: { validFrom, amount, what } }) =>
      validFrom === null ? [] : { from: validFrom, amount: toAmount(toUnits(amount)), what },
    )
    .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
  return {
    asOf: toInstant(seen.time),
    has: toAmount(seen.has),
    promised: toAmount(promised),
    free: toAmount(seen.has > promised ? seen.has - promised : 0n),
    later,
  };
}
