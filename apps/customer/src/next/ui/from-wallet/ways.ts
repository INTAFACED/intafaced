/** What an order from somebody's own wallet can be, and what its form begins with. */
import type { Every, WalletWay } from '../../plug/from-wallet.ts';

export const WAYS: Record<'buy' | 'sell', readonly (readonly [WalletWay, string])[]> = {
  buy: [
    ['now', 'Market'],
    ['at price', 'Limit'],
    ['repeat', 'Recurring'],
  ],
  sell: [
    ['now', 'Market'],
    ['at price', 'Limit'],
    ['stop', 'Stop loss'],
  ],
};
export const EACH: readonly (readonly [Every, string])[] = [
  ['day', 'Day'],
  ['week', 'Week'],
  ['month', '30 days'],
];
export const LASTS: readonly (readonly [string, number])[] = [
  ['1 day', 1],
  ['1 week', 7],
  ['1 month', 30],
  ['3 months', 90],
];
export const AT_FIRST = { times: 12, days: 30 } as const;
export const WHY = 'The money stays in your own wallet until it fills.';
/** Why somebody would pick it, and what they pay for that, before they type anything. */
export const COSTS: Record<WalletWay, string> = {
  now: `${WHY} The permission costs a small network fee.`,
  'at price': `${WHY} The order stays open even if our service is down. The permission costs a small network fee.`,
  repeat:
    'The money stays in your own wallet until each order fills. Our service must be running then. Setup costs a network fee.',
  stop: 'Sells in full or not at all. Our service must be running at that moment. Setup costs a network fee.',
};
