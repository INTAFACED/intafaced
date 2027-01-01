/**
 * AN ORDER SOMEBODY BEGAN TO WRITE, kept in this browser for the account it was written for, so that a closed sheet or a reload doesn't lose it: `plug.unsent`.
 *
 * It is what a hand typed and nothing else: no price that was only proposed, no review, no yes. So it comes back as a form to go on with, its other figures
 * worked out anew. It never goes to our service or to another device, it leaves with a sign-out, and it is gone before an order in its market is sent.
 */
import type { Live, MarketId, Time } from '../plug.ts';

export interface Unsent {
  readonly market: MarketId;
  readonly at: Time;
  /** As the form that wrote it understands it. What it can't read any more it doesn't take. */
  readonly typed: unknown;
}
export interface UnsentPart {
  /** `of`: whose account they belong to. Null: whose stands here isn't known yet, and nobody is told of an order then. */
  readonly all: Live<{ readonly of: string; readonly orders: Readonly<Record<string, Unsent>> } | null>;
  /** `place`: the form and the market it is for. Null: nothing of it stands there any more. */
  keep(place: string, one: Omit<Unsent, 'at'> | null): void;
}
