import type { Check, RecordResult } from '@intafaced/trader-record-contract';
import { abs, CENT, formatAmount, ZERO, type Amount } from '../money.js';
import type { Event, Fill, Transfer } from './events.js';

export const DAY = 86_400_000;
export const iso = (t: number): string => new Date(t).toISOString();
export const dateOf = (t: number): string => iso(t).slice(0, 10);
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
/** A day as people write it. */
export const onDay = (t: number): string => {
  const day = new Date(t);
  return `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`;
};
/** A moment as people write it, to the minute. The rows have every digit of it. */
export const minute = (t: number): string => `${onDay(t)}, ${iso(t).slice(11, 16)}`;
export const atTime = (t: number): string => `${minute(t)} (UTC)`;
export const nextMidnight = (t: number): number => Math.ceil(t / DAY) * DAY;

/** The venue states the value of an account with six decimals. */
export const LAST_DIGIT: Amount = 10n ** 12n;
export const isFill = (event: Event): event is Fill => event.kind === 'fill';
export const isTransfer = (event: Event): event is Transfer => event.kind === 'transfer';
export const show = (amount: Amount): string => formatAmount(amount);
export const usd = (amount: Amount): string => {
  // Cut like every dollar of the tables, so that a sentence names the same amount as they do.
  const cents = abs(amount) / CENT;
  return `${amount < ZERO && cents > 0n ? '-' : ''}$${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
};
export const nearest = (amount: Amount): Amount => ((amount + (amount < ZERO ? -CENT / 2n : CENT / 2n)) / CENT) * CENT;

export type Problem = NonNullable<RecordResult['problem']>;
/** What a check found: nothing wrong, something wrong with its place, or no evidence either way. */
/** Whether a moment is in what the file shows. That is known only when every check is through. */
export type IsShown = (t: number) => boolean;
export type Finding = {
  readonly outcome: Check['outcome'];
  readonly says: string;
  /** Where a figure stands in the sentence: it has to be the one of the rows that are shown, and not of the whole history. */
  readonly inFile?: (isShown: IsShown) => string;
  readonly problem?: Problem;
  /** What was looked up and does not fit. It can be the answer that is wrong, so before the next look it is asked again. */
  readonly suspects?: readonly Want[];
};
export const pass = (says: string | ((isShown: IsShown) => string)): Finding =>
  typeof says === 'string' ? { outcome: 'passed', says } : { outcome: 'passed', says: says(() => true), inFile: says };
/** `at`: where it is, when that is one place. */
export const noEvidence = (says: string, suspects: readonly Want[] = [], at: string | null = null): Finding => ({
  outcome: 'no_evidence',
  says,
  suspects,
  ...(at === null ? {} : { problem: { at, market: null, expected: null, found: null, says } }),
});
export const fail = (says: string, problem: Partial<Problem> = {}, suspects: readonly Want[] = []): Finding => ({
  outcome: 'failed',
  says,
  suspects,
  problem: { at: null, market: null, expected: null, found: null, says, ...problem },
});

/** Something that could be looked up. A record that needs none of it doesn't pay for it. */
export type Want =
  | { readonly kind: 'counterpart'; readonly address: string; readonly t: number; readonly hash: string }
  | { readonly kind: 'prices'; readonly coin: string }
  /** The last price of a day. It is in the same answer as `prices`. */
  | { readonly kind: 'close'; readonly coin: string; readonly day: number }
  /** Some last price, for an overview that is not signed. A record never fails because it could not be paid for. */
  | { readonly kind: 'estimate'; readonly coin: string }
  | { readonly kind: 'rates'; readonly coin: string; readonly day: number }
  /** A transaction on Arbitrum. */
  | { readonly kind: 'bridge'; readonly hash: string };

/** A row of the list of the address on the other side. */
export interface Statement {
  readonly t: number;
  /** The whole entry, written the way `Transfer.raw` is. */
  readonly raw: string;
}
/** USDC that a transaction on Arbitrum moved to the bridge, or from it. */
export interface BridgeMove {
  readonly out: boolean;
  readonly who: string;
  readonly amount: Amount;
  /** Of a withdrawal: its number. */
  readonly nonce: string | null;
}
/** A TWAP order as the venue states it, with how far it got. */
export interface TwapOrder {
  readonly coin: string;
  readonly buy: boolean;
  readonly start: number;
  /** Null while it runs. */
  readonly end: number | null;
  readonly size: Amount;
  readonly value: Amount;
}

/** An action that moves money, as it was signed. */
export interface SignedMove {
  readonly kind: 'send' | 'vault' | 'withdraw';
  readonly hash: string;
  readonly t: number;
  /** Who signed. */
  readonly by: string;
  readonly from: string;
  /** Null: the action does not name it. */
  readonly to: string | null;
  readonly token: string;
  readonly amount: Amount | null;
  /** Of a withdrawal: the moment it was signed. Its entry gets the hash of the bridge later on. */
  readonly signedAt: number | null;
}
/** An order as it was signed, with the app it came through and what that takes, in tenths of a basis point. */
export interface SignedOrder {
  readonly hash: string;
  readonly coin: string;
  readonly buy: boolean;
  readonly size: Amount;
  readonly app: string | null;
  readonly tenths: number;
}
/** Coins that went into staking or came out of it, by the venue's own history of staking. */
export interface Staked {
  readonly t: number;
  readonly amount: Amount;
  readonly into: boolean;
}
/**
 * What the chain's explorer has of this address. It keeps the latest 300 things an address did, orders included. What is in it has to be in
 * the venue's list as well. What is not in it says nothing: a short list can be all there ever was, or an answer that lacks a part.
 */
export interface Signed {
  readonly moves: readonly SignedMove[];
  readonly orders: readonly SignedOrder[];
}

/** Evidence from outside the venue's lists of what happened. `undefined`: not looked up yet. `null`: it isn't there. */
export interface Proofs {
  /** Deposits and withdrawals over the bridge, by the hash of their transaction on Arbitrum. */
  readonly bridge: ReadonlyMap<string, { readonly t: number; readonly moves: readonly BridgeMove[] }>;
  readonly signed: Signed;
  /** From the first time on. */
  readonly staking: readonly Staked[];
  /** What the list of another address says under this hash. */
  readonly counterpart: (address: string, hash: string) => readonly Statement[] | undefined;
  readonly twaps: ReadonlyMap<string, TwapOrder>;
  /** The lowest and the highest price of a day. `day` counts from 1970. */
  readonly prices: (coin: string, day: number) => readonly [Amount, Amount] | null | undefined;
  /** The last price traded up to the end of a day, when that day is over. */
  readonly close: (coin: string, day: number) => Amount | null | undefined;
  /** The last price there is up to a day, settled or not. Only for an overview that is not signed. */
  readonly estimate: (coin: string, day: number) => Amount | null | undefined;
  /** Whether it was traded before, but in the venue's answer not since that day. Then its last price of the day is not settled yet. */
  readonly isWaiting: (coin: string, day: number) => boolean;
  /** The funding rate of each hour of a day, and the moment it was paid, by the venue's list for the whole market. */
  readonly rates: (coin: string, day: number) => ReadonlyMap<number, { readonly t: number; readonly rate: Amount }> | null | undefined;
}

/** Over the bridge: the hash is that of a transaction on Arbitrum. */
export const isBridged = (e: Transfer): boolean => e.venueType === 'deposit' || e.venueType === 'withdraw';
