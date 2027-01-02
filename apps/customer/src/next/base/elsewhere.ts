/** Their wallets that aren't open, in one sentence each: what lies there is in no total on the screen, and nobody should have to look for it. */
import { cmp } from './dec.ts';
import type { Dec } from '../plug.ts';
import type { Elsewhere } from '../plug/money.ts';

const some = (one: Dec | null): one is Dec => one !== null && cmp(one, '0.01') >= 0;
/** `shown`: an amount as the screen writes it. */
export function elsewhereSays({ address, ours, wallet, trading }: Elsewhere, shown: (amount: Dec) => string): string {
  const it = ours ? 'INTAFACED wallet' : `wallet ${address.slice(0, 6)}…${address.slice(-4)}`;
  if (some(wallet)) {
    if (some(trading)) return `${shown(wallet)} in your ${it} and ${shown(trading)} in its trading account aren’t counted here`;
    const silent = trading === null ? ', and its trading account couldn’t be read' : '';
    return `${shown(wallet)} in your ${it} isn’t counted here${silent}`;
  }
  if (some(trading)) {
    const silent = wallet === null ? ', and the wallet couldn’t be read' : '';
    return `${shown(trading)} in the trading account of your ${it} isn’t counted here${silent}`;
  }
  return wallet === null
    ? `Your ${it} couldn’t be read and isn’t counted here`
    : `The trading account of your ${it} couldn’t be read and isn’t counted here`;
}
