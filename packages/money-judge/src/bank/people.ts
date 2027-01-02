import { randomUUID } from 'node:crypto';
import { parseScaledDecimal } from '@intafaced/contracts/compact-decimals';
import type { PretendFrontDoor } from '@intafaced/feature-test-kit';
import { lowerHex } from '@intafaced/feature-kit';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { pretendKey } from '../people.js';
import type { Purchase } from './purchase.js';
import { Setting } from './past.js';
import type { ShopNotice } from './town.js';
import type { Arrival } from './exchange.js';
import type { Paid } from './wallets.js';

/** Money that came or went under a key of its own. `took` is null until somebody heard what became of it. */
export interface Moved {
  readonly key: string;
  readonly cents: bigint;
  took: boolean | null;
  /** Of a payment: where it went. */
  kind?: string;
  /** When it was first asked for, and when somebody first knew what became of it. */
  readonly asked: number;
  known: number | null;
}
/** From one person at the bank to another. */
export interface Passed extends Moved {
  readonly to: Somebody;
}
/** Somebody outside who can be paid by bank transfer. The bank was given their account once, and knows them by a name of its own. */
export interface Payee {
  readonly id: string;
  /** `returned` sends everything back after days, and `stopped` never gets anything. */
  readonly token: 'us' | 'returned' | 'stopped';
  readonly currency: string;
}
/** One bank transfer: at once, or kept for a later moment and perhaps under a name of its own. */
export interface Wire {
  readonly id: string;
  readonly name: string;
  readonly owner: Somebody;
  readonly payee: Payee;
  /** What the other side gets, in its own money, and what it costs in cents. */
  readonly minor: bigint;
  readonly cents: bigint;
  readonly label: string | null;
  firstMs: number;
  /** It goes within a day of being asked for, so it counts with the card and all else that leaves. Anything later counts as a bill. */
  readonly isNow: boolean;
  readonly asked: number;
  /** What the bank last said of it. `refused`: it was never written down. */
  stage: string | null;
  /** When somebody first heard that its money lay aside, and that it was gone. */
  wasOut: number | null;
  wasGone: number | null;
  wantsOff: boolean;
  /** When they said that it goes after all, once a freeze had held it. The bank counts it on that day. */
  resumed?: { readonly asked: number; readonly known: number | null };
  /** Calls for it that are still on their way. */
  flying: number;
  shown?: Shown | null;
  /** Paid by the code that a shop of this town showed for one bill. */
  readonly sale?: Sale;
  /** Out of their own wallet, and Spending has no part in it. */
  readonly from?: 'wallet';
  /** What their own list says of it: the cents that came back, and the cents of it that are ours. */
  backCents?: bigint;
  ours?: bigint;
}
/** What a shop gives back of one bill, in its own money. `null`: nobody knows whether it was taken. */
export interface GivenBack {
  readonly id: string;
  readonly minor: bigint;
  took: boolean | null;
}
/** One bill at a shop of this town, in whole rupiah, and the code that is paid for it. */
export interface Sale {
  readonly id: string;
  readonly seller: Somebody;
  readonly minor: bigint;
  code: string | null;
  /** Everybody who tried to pay it. One of them does, at the most. */
  readonly payers: Wire[];
  readonly backs: GivenBack[];
  /** They asked to call its code off. */
  wantsOff: boolean;
  /** What the shop was last shown of it: the number on the payer's receipt, once it is paid. */
  receipt: string | null;
  /** All that the shop gave back has reached whoever paid. */
  isBack: boolean;
}
/** What the app shows of something that waited while its owner had shut everything: they say whether it goes now, or comes back. */
export interface Shown {
  readonly name: string;
  readonly amount: string;
  readonly dueAt: string;
  /** Until when it was shut. */
  readonly pause: string;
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
  /** When they said that it goes after all, once a freeze had held it. The bank counts it on that day. */
  resumed?: { readonly asked: number; readonly known: number | null };
  readonly asked: number;
  wasOut: number | null;
  wasGone: number | null;
  shown?: Shown | null;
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
/** People of whom nothing is known but a name. Their wallets are made up from the number of the day, and are worth nothing anywhere. */
export const strangers = (seed: number, names: readonly string[], front: Pick<PretendFrontDoor, 'account'>): Somebody[] =>
  names.map((name) => {
    const key = pretendKey(`${seed} ${name}`);
    return new Somebody(front.account(name), name, lowerHex(privateKeyToAccount(key).address), key);
  });

export class Somebody {
  readonly funds: Moved[] = [];
  /** What was sent to their Spending over the network, by themselves or by the exchange. */
  readonly arrivals: Arrival[] = [];
  readonly spends: Moved[] = [];
  /** What left their Spending for their own wallet, by the name of each move. */
  readonly homes: Moved[] = [];
  /** Their dollars lie in their own wallet from now on. */
  isHome = false;
  /** Out of their wallet, to people and by links. */
  readonly pays: Paid[] = [];
  readonly cards: Card[] = [];
  readonly bills: Dated[] = [];
  readonly sends: Passed[] = [];
  /** What others sent them. */
  readonly gets: Passed[] = [];
  readonly wires: Wire[] = [];
  readonly payees: Payee[] = [];
  /** Their Spending, as the app names it. */
  space: string | null = null;
  /** Shut by themselves, and by the lock for a stolen phone. */
  readonly frozen = new Setting(false);
  readonly locked = new Setting(false);
  constructor(
    readonly id: string,
    readonly name: string,
    readonly wallet: string,
    /** Of their wallet, where they can sign. */
    readonly key: Hex | null = null,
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
