import { cash, units } from './core';
import type { CloseIn } from './drafts';

/** How much a close takes, as it was typed: "close 0.02 BTC", "close $500.00", "close 50%". Without a size that can be read, only "close". */
export function closeWords(size: string, counts: CloseIn | undefined, coin: string): string {
  if (!/^\d+(\.\d+)?$/.test(size)) return 'close';
  return `close ${counts === 'base' ? `${units(size)} ${coin}` : counts === 'quote' ? cash(size) : `${size}%`}`;
}
