/** The one payment out of a room (a shop, a bill, a pass) that a wallet they brought is asked for right now. Whoever leaves that room takes the press back. */
let now: AbortController | null = null;
/** Aborted once they have left. `end`: the wallet has answered. */
export function askedNow(): { readonly left: AbortSignal; readonly end: () => void } {
  const mine = (now = new AbortController());
  return { left: mine.signal, end: () => void (now === mine && (now = null)) };
}
export const leaveAsked = (): void => now?.abort();
