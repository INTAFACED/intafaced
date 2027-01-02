/**
 * Every text of the app reaches the page through these two calls, so this is the one place where it can be said in another language. The build puts this file
 * where React's own stands (`scripts/one-voice.mjs`). In English they are React's own functions, and nothing is asked.
 */
import { Fragment, jsx as plain, jsxs as plainAll } from 'react/jsx-runtime';

export { Fragment };
export let jsx = plain;
export let jsxs = plainAll;
/** What an element gets, with its words in the language that was chosen. */
export type Reads = (type: unknown, props: Record<string, unknown>) => Record<string, unknown>;
/** Null: English again. What stands on the page is said anew once it is drawn again. */
export function speakThrough(reads: Reads | null): void {
  jsx = reads ? (type, props, key) => plain(type, reads(type, props as Record<string, unknown>), key) : plain;
  jsxs = reads ? (type, props, key) => plainAll(type, reads(type, props as Record<string, unknown>), key) : plainAll;
}
/** For a line that a screen takes apart before it is drawn, such as one of the manual with its bold names: the whole of it, said. */
export const lineSaid = (words: string): string => (jsx('p', { children: words }).props as { readonly children: string }).children;
