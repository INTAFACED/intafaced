/**
 * The wallet they chose stands in this browser and lets nobody in: it is locked, or it never answered. Their money can't be read before it opens, and
 * asking longer changes nothing. So it is an answer, and every place that waits for a balance says it with the button that helps.
 */
import { cell } from './cell';

/** By the name it signs with (`rdns`). Null: none was found shut. */
export const shutWallet = cell<string | null>({ is: 'known', value: null, at: 0 });
export const isShut = (rdns: string | null | undefined): boolean => {
  const now = shutWallet.read();
  return !!rdns && 'value' in now && now.value === rdns;
};
export const foundShut = (rdns: string | null): void => shutWallet.set({ is: 'known', value: rdns, at: Date.now() });

const SHOWN = 24;
export const walletName = (name: string): string => name.trim().slice(0, SHOWN) || 'Your wallet';
/** Where the balance would stand. A screen knows the sentence by its beginning (`ui/columns/state.tsx`). */
export const closedWords = (name: string): string => `${name} is closed, so your balance can’t be read.`;
