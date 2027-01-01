import type { Feature } from '../../feature';
export default {
  name: 'TWAP orders from another app',
  called: [
    'exchange TWAP',
    'TWAP started elsewhere',
    'position changes by itself',
    'orders in pieces at the exchange',
    'my orders',
    'what do I have open',
  ],
  for: 'Home and Search explain position changes from exchange TWAPs.',
  never: [
    'An unread list never means none.',
    'Filled comes from all pieces or the live connection. Otherwise it is unknown.',
    'Warn when remaining pieces together can reverse the position. Reduce only stops at flat.',
    'Separate reads never prove which fills the position includes.',
    'Never show another account’s orders.',
    'Never delay a close or stop.',
  ],
  note: 'Read only. The practice exchange has none.',
  reads: ['order'],
  on: {
    desktop: 'apps/customer/src/next/ui/desk/parts/Ledger.tsx#Ledger',
    phone: 'apps/customer/src/next/ui/columns/spread.tsx#SpreadRows',
  },
  code: [
    'apps/customer/src/next/live/orders/over-time.ts#overTime',
    'apps/customer/src/next/base/OverTime.tsx#OverTimeRows',
    'apps/customer/src/next/base/spread.ts#twapLeft',
    'apps/customer/src/next/ui/glass/stage-told.ts#ordersIn',
    'apps/customer/src/next/live/orders/still-trades.ts#effects',
    'packages/venue-hyperliquid/src/reads.ts#ordersOverTime',
  ],
  marks: ['ordersOverTime', 'OverTimeRows', 'useOverTime'],
  proof: [
    'apps/customer/src/next/live/orders/over-time.test.ts',
    'apps/customer/src/next/live/orders/still-trades.test.ts',
    'apps/customer/src/next/ui/desk/parts/over-time.test.tsx',
    'apps/customer/src/next/ui/glass/stage-told.test.ts',
    'packages/venue-hyperliquid/src/venue.test.ts',
  ],
} satisfies Feature;
