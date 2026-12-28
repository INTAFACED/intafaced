/**
 * What a sentence asks for that was said the way people talk: "put 200 bucks on eth going up and get me out if it drops 3 percent". Each order in it is a
 * line of its own, exact and complete, or the one question that is left. Nothing here is sent: every line goes through the same review as a typed one.
 */
import type { Dec, MarketId, Said } from '../plug.ts';

/** A trade or a buy that is wanted, as far as it was said. */
export interface Asks {
  readonly market: MarketId;
  readonly side: 'long' | 'short';
  /** One of these four says how much. `share`: of the money that is free. `risk`: what it may lose, in dollars or as a share of the account. */
  readonly usd?: Dec;
  readonly coins?: Dec;
  readonly share?: Dec;
  readonly risk?: { readonly usd: Dec } | { readonly share: Dec };
  readonly lever?: Dec;
  readonly at?: Dec;
  readonly stop?: Dec | 'none';
  /** `r`: so many times what it risks. */
  readonly target?: Dec | 'none' | { readonly r: Dec };
}
export type Want =
  | { readonly is: 'order'; readonly line: string; readonly said: Said; readonly open?: Asks }
  /** An order that waits until a price is met. */
  | { readonly is: 'wait'; readonly line: string }
  /** "Tell me when …". */
  | { readonly is: 'tell'; readonly line: string }
  /** `next`: whole lines that would answer it. */
  | { readonly is: 'ask'; readonly words: string; readonly next: readonly string[] };
export interface Heard {
  /** Empty: it says nothing to do, so no order is made of its words. */
  readonly wants: readonly Want[];
  /** How sure the words are that this is about an order: "2" says so itself, "1" is an amount beside a market, "0" nothing of the kind. */
  readonly sure: 0 | 1 | 2;
  /** Each word of it was accounted for by the reader that needs no model. */
  readonly every?: true;
  /** It is a plain question, and this is its answer, from the account or the market as it is now. `own`: from their account. Then nothing is wanted. */
  readonly fact?: { readonly words: string; readonly own: boolean };
}
