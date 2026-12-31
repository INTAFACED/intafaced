import type { Carry, Left, MoneyPromise, Purse, Take } from './schemas.js';

/** A clear no: nothing was taken, and nothing may be sent. */
export const TAKE_NOS = [
  'money.not_enough',
  /** Its time is over, or it was let go. It is never taken again. */
  'money.over',
  /** The same key with other terms. */
  'money.key_used',
  /** This wallet's payment number stands for something else. */
  'money.number_used',
  /** What it gives back isn't known here, hasn't arrived, or was paid to somebody else. */
  'money.refund_unknown',
  'money.refund_too_much',
  /** The payer has turned payments from their wallet off. */
  'money.off',
  /** More than the payer lets go in 24 hours. */
  'money.over_day',
  /** Savings go only into the one contract that brings them back. */
  'money.not_there',
] as const;
export type TakeNo = (typeof TAKE_NOS)[number];
export type TakeAnswer = { readonly ok: true; readonly promises: readonly MoneyPromise[] } | { readonly ok: false; readonly code: TakeNo };

/** Nobody knows whether it was taken. The same call with the same keys asks again, and until it answers nothing may be sent. */
export class MoneyUnanswered extends Error {
  constructor(why: string, options?: ErrorOptions) {
    super(`money.unseen: ${why}`, options);
    this.name = 'MoneyUnanswered';
  }
}

/** What a part of the app asks about promises. The service answers it, and `memory.ts` does in tests, by the same laws (`laws.ts`). */
export interface MoneyDoor {
  /** Before a signature is stored or sent. All of these or none. */
  take(what: Take): Promise<TakeAnswer>;
  /** What was signed before promises were kept here. */
  carry(what: Carry): Promise<void>;
  /** Null: there is no such promise of this part of the app. */
  read(key: string): Promise<MoneyPromise | null>;
  /**
   * Only for what the part of the app never had a signature for, and never will have under this take: it is gone for good, dropped by whoever would have
   * signed. The same key can be taken anew afterwards.
   */
  letGo(key: string): Promise<MoneyPromise | null>;
  purse(whose: { readonly userId: string; readonly wallet: string }): Promise<Purse>;
}

/** What of a day is left before anybody asks to move money. */
export interface DayLeft {
  readonly limited: boolean;
  /** So much goes through, and not a cent more. Null: there is no limit. */
  readonly left: string | null;
  /** When more fits again, the first one first, and how much more than before. With `left` it makes what fits at that moment. */
  readonly frees: { from: string; amount: string }[];
}
export interface DayAnswer {
  readonly ok: boolean;
  readonly limited: boolean;
  /** How much of the day there is after it. Null: there is no limit. */
  readonly left: string | null;
  /** After a no: from when on it fits. Null: never, it is more than a whole day. */
  readonly again: string | null;
}
/** What whoever keeps Spending asks, so that one limit holds for the card, the bank, people and the wallet together. */
export interface DayDoor {
  /**
   * Before money leaves Spending, by the key of that move. Not `ok`: nothing may leave. The same key counts once. `happened`: it left while nobody
   * answered here, so it is counted and not judged. `bill`: money that is set aside for one, which counts for itself.
   */
  take(what: Left & { readonly counts: 'day' | 'bill'; readonly happened: boolean }): Promise<DayAnswer>;
  /**
   * All that has come back of it so far. Less than was said before changes nothing. A key whose whole amount came back is over: also when this comes
   * before the question did, so that one that was still on its way counts nothing. Another try takes another key.
   */
  back(what: Left): Promise<void>;
  /** For the words on a page and nothing else: it counts and holds nothing, so only `take` decides. */
  read(what: { readonly userId: string; readonly asset: Left['asset'] }): Promise<{ readonly day: DayLeft; readonly bill: DayLeft }>;
}
