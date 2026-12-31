/** What the first picture needs of "weird: …": whether anybody takes it, and our words for it. What sends it (felt.ts) comes with the first one that is sent. */
export const SENT = 'Sent. Keep trading.';
/** What the word on the desk writes into Search. */
export const WEIRD = 'weird: ';
export interface Came {
  words: string;
  good: boolean;
}
export const LOST: Came = { words: 'It didn’t reach us. Your words are still here: press Enter again.', good: false };
const page = (): string | undefined => (typeof document === 'undefined' ? undefined : document.documentElement.dataset['felt']);
/** Does the page around the app take a sentence? It says so on the page itself, before the app is drawn. */
export const taken = (): boolean => page() !== undefined;
/** And does it keep what is pressed and seen here for some days, so that we can look at the moment? Whoever comes in is told: `KEPT`. */
export const kept = (): boolean => page() === 'seen';
export const KEPT =
  'We keep what you press and see here for seven days, so that we can look at a moment you call weird. Never a password or a code.';
