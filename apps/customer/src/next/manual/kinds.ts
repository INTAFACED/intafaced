/**
 * How a page of the manual is written. One file per page, in `pages/`; the app draws it and Search answers with how it opens.
 *
 * In every text: **a name as the screen writes it**, `a line for Search`, [[M]] a key, and [words](page) a way to another page. A name that the code can
 * say comes from the code, through `named`. Any other bold name has to stand somewhere in the app, or `manual.test.ts` fails.
 */
import type { Head } from '../base/manual.ts';
import type { Visit } from '../base/house.ts';
import { keys } from '../base/keys.ts';

export type Block =
  | string
  /** One step after another. */
  | { readonly steps: readonly string[] }
  /** Where somebody does it, and what they do there. */
  | { readonly ways: readonly (readonly [where: string, what: string])[] }
  /** The first column is what the others are about. */
  | { readonly table: readonly [head: readonly string[], ...rows: (readonly string[])[]] }
  /** What each thing is, in a line of its own. */
  | { readonly facts: readonly (readonly [name: string, words: string])[] };
export interface Part {
  readonly title: string;
  readonly has: readonly Block[];
}
export interface Page extends Head {
  readonly part: PartName;
  /** The records (`*.feature.ts`) it explains, by name: `pnpm feature` names this page to whoever changes one of them. */
  readonly about: readonly string[];
  readonly parts: readonly Part[];
  /** Where it is done. */
  readonly act?: { readonly words: string; readonly desktop: Visit; readonly phone?: Visit };
  readonly next: readonly string[];
}
/** The parts of the manual, in the order in which somebody needs them. */
export const PARTS = ['Start here', 'Trade', 'Find a trade', 'Your desk', 'Stay safe', 'Your money', 'Pay and get paid'] as const;
export type PartName = (typeof PARTS)[number];

/** A name that the app itself works out, so that it can't be another one here. */
export const named = (name: string): string => `**\u2060${name}**`;
/** A key as it is printed on the keyboard in front of them: `key('Shift+B')`. */
export const key = (chord: string): string =>
  `[[${keys(chord.replace('Mod', 'mod').replace('Alt', 'alt').replace(/Shift/, 'shift').replace(/Enter/, 'enter'))}]]`;
