import type { Carry, MoneyPromise, Purse, Take } from './schemas.js';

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
