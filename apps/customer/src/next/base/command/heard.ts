/** What somebody types in the language they chose, before Search looks for it. The language itself brings this, so in English every word stays as it is. */
export interface Tongue {
  /** A whole question, or the whole name of a room, in the English words that Search knows. An order as well: the same reader reads it. Null: it isn't one. */
  readonly line: (text: string) => string | null;
  /** What a row is called on the screen. Null: it has no name in this language. */
  readonly name: (title: string) => string | null;
  /** An order that Search offers, in the words of this language that are read as exactly that order. Null: there are none. */
  readonly order?: (line: string) => string | null;
}
let tongue: Tongue | null = null;
export const hearIn = (next: Tongue | null): void => void (tongue = next);
/** The other languages people type in, whatever the screens speak (`speech/app/also-heard.ts`). Null: that file isn't here yet. */
let others: ((text: string) => string | null) | null = null,
  coming: Promise<void> | null = null;
export const bringOthers = (): Promise<void> =>
  (coming ??= import('../../speech/app/also-heard.ts').then(
    (it) => void (others = it.alsoHeard),
    () => void (coming = null),
  ));
export const heard = (text: string): string => tongue?.line(text) ?? others?.(text) ?? text;
export const alsoCalled = (title: string): string | null => tongue?.name(title) ?? null;
/** An order as the person would type it. What can't be said so that it is read as the very same order stays as it is. */
export const inTheirWords = (line: string): string => tongue?.order?.(line) ?? line;
/** A question that is offered, as it stands in the field once it is pressed: in the words that were on it, where those are understood. */
export function asOffered(question: string): string {
  const shown = alsoCalled(question);
  return shown !== null && tongue?.line(shown) ? shown : inTheirWords(question);
}
