/**
 * In which language a screen speaks. English stands in the code, and its Spanish stands beside it in `sentences.ts`: a sentence that isn't on that list
 * doesn't compile. Only the dollar shop asks for Spanish, and only the shop in rupiah for Indonesian (`indonesian.ts`), so everything else gets `ENGLISH`
 * and loads none of it.
 */
import { createContext, useContext } from 'react';
import type { RUPIAH } from './indonesian.ts';
import type { SENTENCES } from './sentences.ts';

export type Lang = 'en' | 'es' | 'id';
type Places = typeof SENTENCES;
/** Every sentence there is, in English. */
export type Sentence = { [P in keyof Places]: keyof Places[P] & string }[keyof Places] | keyof typeof RUPIAH;
/** What has to be filled in: "amount" of "Hold to pay {amount}". */
type Gap<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Gap<Rest> : never;
/** A sentence that stands as it is, with nothing to fill in: what a table of states may hold. */
export type Plain = { [K in Sentence]: [Gap<K>] extends [never] ? K : never }[Sentence];
export type Say = <K extends Sentence>(
  words: K,
  ...fill: [Gap<K>] extends [never] ? [] : [Readonly<Record<Gap<K>, string | number>>]
) => string;
export interface Speech {
  readonly lang: Lang;
  readonly say: Say;
  /** A sum as the app writes it, "$1,500.50", so that it is read right here. In Spanish it always names dollars: there "$" is another money. */
  money(shown: string): string;
  /** Rupiah as the app writes them, "Rp 45,000". In Indonesian that is "Rp 45.000". */
  rupiah(shown: string): string;
  /** A day as the app writes it, and when that is. */
  date(shown: string, at: number | string, weekday?: boolean): string;
  /** Why something didn't go, by its code. In English the service says it itself. */
  no(code: string | null | undefined, words: string): string;
  /** What the engine or a step calls itself, in English. What isn't on the list stays as it is, or is said by `otherwise`. */
  heard(words: string, otherwise?: Plain): string;
}
export const filled = (words: string, by: Readonly<Record<string, string | number>> = {}): string =>
  words.replace(/\{(\w+)\}/g, (gap, name: string) => String(by[name] ?? gap));
export const ENGLISH: Speech = {
  lang: 'en',
  say: (words, ...[by]) => filled(words, by),
  money: (shown) => shown,
  rupiah: (shown) => shown,
  date: (shown) => shown,
  no: (_, words) => words,
  heard: (words) => words,
};
export const SpeechIs = createContext<Speech>(ENGLISH);
export const useSpeech = (): Speech => useContext(SpeechIs);
