/** A sentence that a model on our server read. It only says what was meant: what stands here was worked out and checked on this side. */
import type { MarketId, Said } from '../plug';

export interface HeardOrder {
  /** The same as somebody would type it, for our own reader. */
  readonly line: string;
  /** Only where no line says it exactly: one waiting order of several, or a list of trades. */
  readonly said?: Said;
}
export type HeardSentence =
  | { readonly is: 'orders'; readonly orders: readonly HeardOrder[] }
  /** `orders`: what each answer would come to, or what of the sentence is clear already. `replies`: short answers, each goes behind the sentence. */
  | { readonly is: 'ask'; readonly say: string; readonly orders: readonly HeardOrder[]; readonly replies: readonly string[] }
  | { readonly is: 'answer'; readonly say: string }
  /** It was no order and no question. */
  | { readonly is: 'nothing' }
  /** It is being read. */
  | { readonly is: 'reading' }
  /** Nobody could read it: everything is as if this didn't exist. */
  | { readonly is: 'off' };

export interface Heard {
  /** Whether sentences are read at all, for this person and now. False until that is known: then everything is as if this didn't exist. */
  on(): boolean;
  /** What came of these words. Null: nobody asked for them yet. The same words keep their orders, so that a second one still counts from before the first was sent. */
  of(text: string, here: MarketId | null): HeardSentence | null;
  ask(text: string, here: MarketId | null): void;
  watch(onChange: () => void): () => void;
}
