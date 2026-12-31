import type { Purchase } from './purchase.js';
import { Setting } from './past.js';

/** Money that came or went under a key of its own. `took` is null until somebody heard what became of it. */
export interface Moved {
  readonly key: string;
  readonly cents: bigint;
  took: boolean | null;
}
export type Status = 'active' | 'frozen' | 'closed';
export class Card {
  took: boolean | null = null;
  readonly status = new Setting<Status>('active');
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
}
/** What a shop shows at its till. Whoever has the code can pay it, and one of them does. */
export interface Till {
  readonly id: string;
  readonly shop: string;
  readonly seller: Somebody;
  readonly cents: bigint;
  took: boolean | null;
  readonly payers: { readonly who: Somebody; readonly card: Card }[];
}
/** What a shop has to do for one purchase of its own. */
export interface Visit {
  readonly purchase: Purchase;
  readonly card: Card;
  readonly cents: bigint;
  /** What it was told about its question. */
  yes: boolean | null;
  /** What it sent and hasn't heard about. Nothing else goes out before that. */
  open: Readonly<Record<string, unknown>> | null;
  readonly sent: Readonly<Record<string, unknown>>[];
  taken: bigint;
  back: bigint;
  disputed: bigint;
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
  const [, sign, whole, part = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(text)) ?? [];
  if (whole === undefined || /[1-9]/.test(part.slice(2))) throw new Error(`${String(text)} isn’t an amount in dollars and cents`);
  const cents = BigInt(whole) * 100n + BigInt(part.slice(0, 2).padEnd(2, '0'));
  return sign === '-' ? -cents : cents;
}
export const dollars = (cents: bigint): string => {
  const plus = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${plus / 100n}.${String(plus % 100n).padStart(2, '0')}`;
};
