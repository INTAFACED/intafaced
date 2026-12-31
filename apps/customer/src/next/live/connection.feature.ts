import type { Feature } from '../feature';

export default {
  name: 'Lost connection',
  called: ['offline', 'connection lost', 'reconnect', 'reconnecting', 'no internet', 'old prices', 'late prices', 'disconnected'],
  for: 'Says that prices are old and since when, and picks everything up again once the line is back.',
  never: [
    'An old price is never shown as one of now, on no page and in no answer.',
    'One minute is named everywhere for the same old price.',
    'A market is not called closed because its prices are away.',
  ],
  note: 'After a drop the market in front of them comes back first, then the watchlist.',
  reads: ['price', 'selection'],
  changes: ['price'],
  on: { desktop: 'apps/customer/src/next/ui/desk/index.tsx#Reconnecting', phone: 'apps/customer/src/next/ui/phone/aged.tsx' },
  code: [
    'apps/customer/src/next/base/prices.ts#useAge',
    'apps/customer/src/features/trade/venue/live-market.ts',
    'apps/customer/src/features/trade/venue/live-updates.ts',
    'apps/customer/src/next/ui/phone/aged.tsx',
  ],
  proof: [
    'apps/customer/src/features/trade/venue/live-market.test.ts',
    'apps/customer/src/next/live/prices-away.test.ts',
    'apps/customer/src/next/ui/phone/aged.test.tsx',
  ],
} satisfies Feature;
