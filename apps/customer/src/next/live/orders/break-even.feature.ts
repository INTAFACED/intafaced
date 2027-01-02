import type { Feature } from '../../feature';

export default {
  name: 'Stop to entry with fees',
  called: ['break even', 'breakeven', 'stop to entry', 'all stops to entry', 'everything to breakeven'],
  for: 'Moves the stop to where the trade ends without a loss, its fees included.',
  never: [
    'Fees that aren’t known are said, never counted as zero.',
    'The new stop stands before the old one goes.',
    'For several trades at once no stop moves further away, and one that trails the price stays.',
    'The offer under a trade opens the review and sends nothing.',
  ],
  note: 'On the key E, for every open trade on Shift+E and in the head of Positions once two can go, in Search, on our service, and offered under one trade once it is ahead by what it risked.',
  reads: ['position', 'price', 'result'],
  changes: ['protection'],
  keys: ['Stop to entry with fees', 'All stops to entry'],
  on: { desktop: 'apps/customer/src/next/ui/desk/DeskKeys.tsx', phone: 'apps/customer/src/next/ui/columns/to-entry.tsx#ToEntry' },
  code: [
    'services/svc-trade/src/venue/breakeven.ts',
    'apps/customer/src/next/live/orders/so-far.ts',
    'apps/customer/src/next/ui/desk/DeskKeys.tsx',
    'apps/customer/src/next/base/stop-to-entry.ts#useEntryOffer',
    'apps/customer/src/next/base/to-entry.ts#toEntry',
    'apps/customer/src/next/ui/columns/to-entry.tsx#ToEntry',
    'apps/customer/src/next/ui/desk/parts/Ledger.tsx',
  ],
  marks: ['breakevenAt', 'Stop to entry with fees'],
  proof: [
    'services/svc-trade/src/venue/breakeven.test.ts',
    'apps/customer/src/next/ui/desk/stop-keys.test.tsx',
    'apps/customer/src/next/base/stop-to-entry.test.tsx',
  ],
} satisfies Feature;
