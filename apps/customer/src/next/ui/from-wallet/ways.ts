/** What an order from somebody's own wallet can be, and what its form begins with. */
import type { Every, WalletWay } from '../../plug/from-wallet.ts';

export const WAYS: Record<'buy' | 'sell', readonly (readonly [WalletWay, string])[]> = {
  buy: [
    ['now', 'Now'],
    ['at price', 'At a price'],
    ['repeat', 'Regularly'],
  ],
  sell: [
    ['now', 'Now'],
    ['at price', 'At a price'],
    ['stop', 'If it falls'],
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
export const WHY = 'The money stays in your own wallet until it trades.';
/** Why somebody would pick it, and what they pay for that, before they type anything. */
export const COSTS: Record<WalletWay, string> = {
  now: `${WHY} Allowing it takes a small network fee.`,
  'at price': `${WHY} It waits even while we are away. Allowing it takes a small network fee.`,
  repeat:
    'The money stays in your own wallet until each one trades. Our service has to be running then. Setting it up takes a network fee.',
  stop: 'It sells everything or nothing, and our service has to be running at that moment. Setting it up takes a network fee.',
};
