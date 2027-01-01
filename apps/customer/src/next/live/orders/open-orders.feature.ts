import type { Feature } from '../../feature';

export default {
  name: 'Open orders',
  called: [
    'working orders',
    'cancel an order',
    'change an order',
    'move orders',
    'pending orders',
    'move an order',
    'move an order by a sentence',
  ],
  for: 'Shows what waits at the exchange, and changes, moves or cancels it, one or many.',
  never: [
    'The old order is gone, and nothing more of it filled, before the new one is placed.',
    'A stop never leaves with its order without a word.',
    'A cancel after a partial fill leaves the filled part protected.',
  ],
  note: 'In a frozen account the wallet itself signs a cancel. The stop and target of an open trade stay, and no new one can be set.',
  reads: ['order', 'price', 'selection'],
  changes: ['order', 'protection'],
  panels: ['orders'],
  does: ['plug:change order', 'plug:move orders', 'plug:cancel'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Ledger.tsx', phone: 'apps/customer/src/next/ui/columns/lists.tsx#OrderIs' },
  code: [
    'apps/customer/src/next/live/orders/change.ts',
    'apps/customer/src/next/live/orders/move-orders.ts',
    'apps/customer/src/next/live/orders/keep.ts',
    'apps/customer/src/next/ui/desk/parts/Ledger.tsx',
  ],
  proof: [
    'apps/customer/src/next/live/orders/move-orders.test.ts',
    'apps/customer/src/next/live/orders/keeps-then.test.ts',
    'services/svc-trade/src/venue/close-while-frozen.test.ts',
    'apps/customer/src/next/ui/desk/parts/many-orders.test.tsx',
    'apps/customer/tests/real-app/next-split-venue.pw.mjs',
  ],
} satisfies Feature;
