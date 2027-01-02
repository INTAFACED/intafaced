/** "Which one?" about the trades somebody holds: each can be picked, or the question says how many more there are and how to reach them. None is left out in silence. */
/** So many are offered as rows. */
export const CHOICES = 8;
export function whichOf(ask: string, lines: readonly string[]): { readonly words: string; readonly next: readonly string[] } {
  const next = lines.slice(0, CHOICES),
    more = lines.length - next.length;
  return { words: more ? `${ask} ${more} more by name, like “${lines[CHOICES]!}”.` : ask, next };
}
/** The answers to it are shown whole. Other ways to go on are only a few ideas. */
export const asksHeld = (words: string | null | undefined): boolean =>
  /^Which (?:one\?|one do you want to close\?|trade\?|market\?|position\b)/.test(words ?? '');
