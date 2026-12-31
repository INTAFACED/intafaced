import type { Carry, MoneyPromise, Purse, Take } from './schemas.js';

/** A clear no: nothing was taken, and nothing may be sent. */
export type TakeNo =
  'money.not_enough' | 'money.over' | 'money.key_used' | 'money.number_used' | 'money.refund_unknown' | 'money.refund_too_much';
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
  letGo(key: string): Promise<MoneyPromise | null>;
  purse(whose: { readonly userId: string; readonly wallet: string }): Promise<Purse>;
}
