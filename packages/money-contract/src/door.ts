import type { CameBack, CardAsks, Carry, GivesBack, Leaves, Left, MoneyPromise, Purse, Take } from './schemas.js';

/** A clear no: nothing was taken, and nothing may be sent. */
export const TAKE_NOS = [
  'money.not_enough',
  /** Its time is over, or the token took its number for nothing. It is never taken again. */
  'money.over',
  /** The same key with other terms. */
  'money.key_used',
  /** This wallet's payment number stands for something else. */
  'money.number_used',
  /** What it gives back isn't known here, was paid to somebody else, or this would go to somebody who didn't pay it. */
  'money.refund_unknown',
  /** What it gives back has arrived, and the network could still take that back. Later it goes. */
  'money.refund_early',
  'money.refund_too_much',
  /** The payer has turned payments from their wallet off. */
  'money.off',
  /** The payer has frozen everything of theirs. */
  'money.frozen',
  /** More than the payer lets go in 24 hours. */
  'money.over_day',
  /** Savings go only into the one contract that brings them back. */
  'money.not_there',
  /** This wallet is somebody else's here. */
  'money.other_owner',
  /** Something that was signed for this wallet contradicts what stands here. Nothing new until neither of the two can go any more. */
  'money.wallet_held',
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

/** Whose promise is meant. There is no answer without the wallet and its owner. */
export interface Whose {
  readonly userId: string;
  readonly wallet: string;
}
/** What was carried and contradicts what stood here already. It holds up its own wallet and nobody else's. */
export interface Held {
  readonly key: string;
  readonly why: 'other_owner' | 'other_terms' | 'number_used';
}
/**
 * What a part of the app asks about promises. The service answers it, and `memory.ts` does in tests, by the same laws (`laws.ts`).
 *
 * A promise stands for a signature that exists, so it ends when the network says so. Only a savings run can be let go, because nobody but our own runner can
 * hand it in. Store the signature first, as one that has no yes
 * yet, then `take`, and send it only after the yes.
 */
export interface MoneyDoor {
  /**
   * All of these or none. A no by name is for good: the same keys get it again, whatever comes later, and another try takes other keys. While somebody has
   * frozen everything, something new gets such a no, so nothing of it goes by itself afterwards. What has its yes already gets no answer until they thaw it.
   *
   * Asked again after the answer got lost, some of these can be over while others still stand. That is a yes, and each promise says what became of it: one
   * that is `released` can go nowhere any more.
   */
  take(what: Take): Promise<TakeAnswer>;
  /** What was signed before promises were kept here. */
  carry(what: Carry): Promise<readonly Held[]>;
  /** Null: there is no such promise of theirs in this part of the app. */
  read(whose: Whose & { readonly key: string }): Promise<MoneyPromise | null>;
  /**
   * For savings alone, and only for a run that nobody had yet: not written down as sent, and with nobody left who could send it. Its money is free from the
   * answer on. Where its number is taken already, it stays as it is. Go by what the answer says of it.
   */
  letGo(whose: Whose & { readonly key: string }): Promise<MoneyPromise | null>;
  /** `numbers`: payments that may be about to leave this wallet. The answer says which of them are `settled`, read at the same moment as the rest. */
  purse(whose: Whose & { readonly numbers?: readonly string[] }): Promise<Purse>;
  /**
   * For shops alone, and before the wallet signs that money goes back. With a yes, one payment under this number to this wallet, of no more than this and for
   * no longer, counts for no limit. The same words again are the same announcement, and it ends with its number. Where together they are more than what came,
   * those that nobody has asked for yet end too, until they are said again. It is a yes already while the network could still take back what came. `take`
   * waits for that.
   */
  givesBack(what: GivesBack): Promise<{ readonly ok: true } | { readonly ok: false; readonly code: GivesBackNo }>;
  /** For what a contract of ours sent back. `sure`: nothing can take it back any more. Until then, and after every other transaction, it is said again. */
  cameBack(what: CameBack): Promise<{ readonly sure: boolean }>;
  /** The owner of a shared card is asked for their yes, and hears of it also with the app closed. Said again, it is the same question. */
  cardAsks(what: CardAsks): Promise<void>;
}
/** `unknown`: nothing came with that number, or to another wallet, or this doesn't go to who paid it, or its own number was announced for something else. */
export type GivesBackNo = 'money.refund_unknown' | 'money.refund_too_much';

/** What of a day is left before anybody asks to move money. */
export interface DayLeft {
  readonly limited: boolean;
  /** So much goes through, and not a cent more. Null: there is no limit. */
  readonly left: string | null;
  /** The whole limit, whatever of it is left. Left out: there is none. */
  readonly limit?: string | undefined;
  /** It is the one everybody begins with, and they have said nothing of their own. Left out: they set it, or an older service answers. */
  readonly everybodys?: boolean | undefined;
  /** When more fits again, the first one first, and how much more than before. With `left` it makes what fits at that moment. */
  readonly frees: { from: string; amount: string }[];
  /** Their owner stopped payments from the wallet, so none of `left` goes out of it. Left out: they didn’t. */
  readonly off?: boolean | undefined;
  /** How far they can raise the limit, which then counts a day after they ask, and the one that waits already. Left out: they can't. */
  readonly raise?: { to: string; next: { day: string | null; from: string } | null } | undefined;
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
  take(what: Left & { readonly counts: 'day' | 'bill'; readonly happened: boolean; readonly lookup?: true }): Promise<DayAnswer>;
  /**
   * All that has come back of it so far. Less than was said before changes nothing. A key whose whole amount came back is over: also when this comes
   * before the question did, so that one that was still on its way counts nothing. Another try takes another key.
   */
  back(what: Left): Promise<void>;
  /** For the words on a page and nothing else: it counts and holds nothing, so only `take` decides. */
  read(what: { readonly userId: string; readonly asset: Left['asset'] }): Promise<{ readonly day: DayLeft; readonly bill: DayLeft }>;
}

/** What a wallet that we made asks right before it signs something that pays somebody by itself. */
export interface LeavesDoor {
  /** `no` null: it may be signed, and it counts. Without an answer nothing is signed. */
  ask(what: Leaves): Promise<{ readonly no: 'off' | 'over_day' | null; readonly left: string | null; readonly again: string | null }>;
}
