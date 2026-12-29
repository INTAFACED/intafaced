/** A sentence that a model on our server read. It only says what was meant: what stands here was worked out and checked on this side. */
import type { MarketId, Said } from '../plug';

export interface HeardOrder {
  /** The same as somebody would type it, for our own reader. */
  readonly line: string;
  /** Only where no line says it exactly: one waiting order of several, or a list of trades. */
  readonly said?: Said;
  /** Nobody said where its stop is, and everything else is known. */
  readonly lacks?: 'stop';
  /** It needs the money or the coins that the orders before it in the sentence set free. */
  readonly after?: true;
  /** What to call it while no line can be read as it. */
  readonly title?: string;
}
/** The sentence with an answer behind it. */
export const answered = (text: string, answer: string): string => `${text.trim().replace(/[.,;:!?]+$/, '')}, ${answer}`;
export const NO_STOP = 'no stop';
/** A trade that is turned round: its stop and target on the other side of the price. */
export const SAME_STOP = 'stop as far away as now';
export type HeardSentence =
  | { readonly is: 'orders'; readonly orders: readonly HeardOrder[] }
  /** Nothing stands ready before it is answered. `replies`: short answers, each goes behind the sentence, which is then read again. */
  | {
      readonly is: 'ask';
      readonly say: string;
      readonly replies: readonly string[];
      /** What came of an answer that nobody has to read any more, by that answer. */
      readonly settled?: Readonly<Record<string, HeardSentence>>;
      /** The replies are orders, each as it was read: they are shown as their rows are. */
      readonly either?: true;
    }
  | { readonly is: 'answer'; readonly say: string }
  /** The app itself knows what to say to it. */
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
