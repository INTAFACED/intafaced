import { parseScaledDecimal } from '@intafaced/contracts/compact-decimals';
import type { Purchase } from './purchase.js';
import { Setting } from './past.js';
import type { ShopNotice } from './town.js';

/** Money that came or went under a key of its own. `took` is null until somebody heard what became of it. */
export interface Moved {
  readonly key: string;
  readonly cents: bigint;
  took: boolean | null;
  /** Of a payment: where it went. */
  kind?: string;
}
export type Status = 'active' | 'frozen' | 'closed';
export class Card {
  took: boolean | null = null;
  readonly status = new Setting<Status>('active');
  isChanging = false;
  constructor(
    readonly id: string,
    readonly owner: Somebody,
    readonly limit: bigint,
  ) {}
}
/** A bill for a day that comes: the money is set aside, and goes on that day. */
export interface Dated {
  readonly id: string;
  readonly name: string;
  readonly owner: Somebody;
  readonly cents: bigint;
  due: string;
  /** Somebody heard that it is in the book of the bank. */
  took: boolean | null;
  /** They heard that it will not be paid. */
  isOff: boolean;
  /** What the bank last said of it. */
  stage: string | null;
  isAsked?: boolean;
  /** They asked to call it off. */
  wantsOff: boolean;
}
/** What a shop shows at its till. Whoever has the code can pay it, and one of them does. */
export interface Till {
  readonly id: string;
  readonly shop: string;
  readonly seller: Somebody;
  readonly cents: bigint;
  took: boolean | null;
  readonly payers: { readonly who: Somebody; readonly card: Card }[];
  /** What the bank last said of it. */
  said: string | null;
}
/** What a shop has to do for one purchase of its own. */
export interface Visit {
  readonly purchase: Purchase;
  readonly card: Card;
  readonly cents: bigint;
  /** What it was told about its question. */
  yes: boolean | null;
  /** What it sent and hasn't heard about. Nothing else goes out before that. */
  open: ShopNotice | null;
  readonly sent: ShopNotice[];
  taken: bigint;
  back: bigint;
  disputed: bigint;
  released: bigint;
  /** The shop has said that nothing more comes. */
  isClear?: boolean;
  isOver: boolean;
}
export class Somebody {
  readonly funds: Moved[] = [];
  readonly spends: Moved[] = [];
  readonly cards: Card[] = [];
  readonly bills: Dated[] = [];
  /** Shut by themselves, and by the lock for a stolen phone. */
  readonly frozen = new Setting(false);
  readonly locked = new Setting(false);
  constructor(
    readonly id: string,
    readonly name: string,
    readonly wallet: string,
  ) {}
  isShut(from: number, to: number): boolean {
    return this.frozen.between(from, to).every(Boolean) || this.locked.between(from, to).every(Boolean);
  }
}
/** Exact, or it isn't dollars and cents. */
export function centsOf(text: unknown): bigint {
  const cents = parseScaledDecimal(String(text), 2);
  if (cents === null) throw new Error(`${String(text)} isn’t an amount in dollars and cents`);
  return cents;
}
export const dollars = (cents: bigint): string => {
  const plus = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${plus / 100n}.${String(plus % 100n).padStart(2, '0')}`;
};
