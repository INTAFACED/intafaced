/** How a leader trades, in the words that whoever thinks of paying them reads. A loss is said first, as a gain is. */
import type { Trading } from '@intafaced/get-paid-contract';
import { dayOf, sum } from './words.ts';

export const shortOf = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

export function tradingSays({ made, from, to, whole, address, madeUp }: Trading): { readonly head: string; readonly more: string } {
  const lost = made.startsWith('-'),
    much = sum(lost ? made.slice(1) : made),
    days = `${dayOf(from)} to ${dayOf(to)}${whole ? ', since the first deposit' : '. Earlier trades can’t be verified'}`;
  return {
    head: made === '0' ? 'No profit or loss from trading, after all fees' : `${lost ? 'Lost' : 'Made'} ${much} trading, after all fees`,
    more: madeUp
      ? `${days}. Made up, like this seller.`
      : `${days}. Perps on wallet ${shortOf(address)} only. They may trade with other wallets too.`,
  };
}
