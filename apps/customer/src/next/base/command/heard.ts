/** What somebody types in the language they chose, before Search looks for it. The language itself brings this, so in English every word stays as it is. */
export interface Tongue {
  /** A whole question, or the whole name of a room, in the English words that Search knows. Null: it isn't one. Never an order: how an order is read is the same in every language. */
  readonly line: (text: string) => string | null;
  /** What a row is called on the screen. Null: it has no name in this language. */
  readonly name: (title: string) => string | null;
}
let tongue: Tongue | null = null;
export const hearIn = (next: Tongue | null): void => void (tongue = next);
export const heard = (text: string): string => tongue?.line(text) ?? text;
export const alsoCalled = (title: string): string | null => tongue?.name(title) ?? null;
/** A question that is offered, as it stands in the field once it is pressed: in the words that were on it, where those are understood. */
export function asOffered(question: string): string {
  const shown = alsoCalled(question);
  return shown !== null && tongue?.line(shown) ? shown : question;
}
