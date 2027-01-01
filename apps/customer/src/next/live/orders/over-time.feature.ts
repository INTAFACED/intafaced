import type { Feature } from '../../feature';
export default {
  name: 'TWAP orders from another app',
  called: ['exchange TWAP', 'TWAP started elsewhere', 'position changes by itself', 'orders in pieces at the exchange'],
  for: 'Shows an order the exchange itself works off in small pieces, so a position that changes by itself has its reason beside it.',
  never: [
    'A list that couldn’t be read is said, and never shown as none.',
    'What is done is the sum of all its pieces, or what the live connection says. Else it is unknown.',
    'Nobody sees another account’s.',
    'It never holds up a close or a stop.',
  ],
  note: 'Nothing here starts or stops one. The practice exchange has none.',
  reads: ['order'],
  on: {
    desktop: 'apps/customer/src/next/ui/desk/parts/Ledger.tsx#Ledger',
    phone: 'apps/customer/src/next/ui/columns/spread.tsx#SpreadRows',
  },
  code: [
    'apps/customer/src/next/live/orders/over-time.ts#overTime',
    'apps/customer/src/next/base/OverTime.tsx#OverTimeRows',
    'apps/customer/src/next/live/orders/still-trades.ts#afterClosing',
    'packages/venue-hyperliquid/src/reads.ts#ordersOverTime',
  ],
  marks: ['ordersOverTime', 'OverTimeRows', 'useOverTime'],
  proof: [
    'apps/customer/src/next/live/orders/over-time.test.ts',
    'apps/customer/src/next/live/orders/still-trades.test.ts',
    'apps/customer/src/next/ui/desk/parts/over-time.test.tsx',
    'packages/venue-hyperliquid/src/venue.test.ts',
  ],
} satisfies Feature;
