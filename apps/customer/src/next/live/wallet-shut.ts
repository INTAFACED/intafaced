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
/** Where the balance stands, with both ways on. A screen knows both sentences by their shape (`ui/columns/state.tsx`). */
export const shutWords = (name: string): string => `${name} isn’t connected, so your balance can’t be read.`;
/** Everywhere else that waits for that wallet. */
export const openWords = (name: string): string => `Open ${name} to see it.`;
/** It was asked to sign and nobody answered there. The question stays open in it, and a page can't take it back. */
export const lateWords = (name: string): string =>
  `${name} didn’t answer in time. Nothing was sent. The question may still be open there, and a yes to it now does nothing. Reject it, then try again.`;
