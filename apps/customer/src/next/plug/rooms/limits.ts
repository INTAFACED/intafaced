/** What may leave this person, what still can, and what each payment from their wallet was for. */
import type { Dec, Live, Refused, Time } from '../../plug.ts';

export interface Ward {
  /** Nothing new leaves the wallet since then. Null: it isn't off. */
  readonly offSince: Time | null;
  /** The most that may leave in 24 hours. Null: there is no limit. */
  readonly day: Dec | null;
  /** What everybody has who has said nothing. Null: there is none. */
  readonly start: Dec | null;
  /** The app's own, which nobody gets above. More than `start`, where they can raise theirs. */
  readonly most: Dec | null;
  /** What went in the last 24 hours together with what can still go beside it. It may not have left yet. */
  readonly wentOut: Dec;
  /** So much can still leave now, by the same rule that refuses. Null: there is no limit. */
  readonly left: Dec | null;
  /** When more can go again, the first one first, and how much more than before. */
  readonly frees: readonly { readonly from: Time; readonly amount: Dec }[];
  /** A higher one that was asked for, and from when on it holds. `day` null: none at all. */
  readonly next: { readonly day: Dec | null; readonly from: Time } | null;
}
export interface Paid {
  readonly id: string;
  /** What they wrote, or the name of what they bought. Empty: nothing was written. */
  readonly title: string;
  /** What the one who is paid was called then. Null: whoever opens the link. */
  readonly payee: string | null;
  /**
   * `signed`: the wallet signed it for somebody else to hand in, and no part of the app says what it is for. `sent`: the wallet was let send it itself, and
   * the network has shown nothing of it. It can have been turned down on its way.
   */
  readonly kind: 'person' | 'link' | 'purchase' | 'membership' | 'refund' | 'saving' | 'payout' | 'signed' | 'sent';
  readonly amount: Dec;
  /** `on its way`: signed, and the network shows nothing of it. `later`: it can't be taken before `from`. `over`: it never left, and can't any more. */
  readonly state: 'later' | 'on its way' | 'arrived' | 'over';
  readonly from: Time | null;
  /** When it can't go any more, for what was only signed. */
  readonly until?: Time;
  readonly at: Time;
  /** What came back of it. "0": nothing. */
  readonly refunded: Dec;
}
/** What Activity asks about one transfer. `refund`: it brought money back for that payment. Null: no payment of ours was behind it. */
export type WhatFor = { readonly is: 'paid' | 'refund'; readonly of: Paid } | null;
export interface LimitsPart {
  readonly ward: Live<Ward>;
  /** Everything that can still leave the wallet, today or later. */
  readonly open: Live<readonly Paid[]>;
  /** What a transaction was for. `moved`: how many dollars left them in it, below zero, or came back. */
  whatFor(transaction: string, moved: Dec): Live<WhatFor>;
  /** Each is said only once the service has it. */
  off(): Promise<true | Refused>;
  on(): Promise<true | Refused>;
  /** Null: no limit of their own any more. */
  day(amount: Dec | null): Promise<true | Refused>;
}
