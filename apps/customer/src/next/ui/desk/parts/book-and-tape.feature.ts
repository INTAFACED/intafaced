import type { Feature } from '../../../feature';

export default {
  name: 'Order book and trades',
  called: [
    'orderbook',
    'level 2',
    'ladder dom',
    'book',
    'order book',
    'tape',
    'prints',
    'dom',
    'time and sales',
    'own orders',
    'large trades',
    'trade size',
  ],
  for: 'Shows what waits in the market and what just traded. A press on a price puts it in the order. Your own orders are marked, and each can be cancelled there.',
  never: [
    'A press sets a price, never a size, and never an order unless one-click trading is on.',
    'A quiet tape shows its age.',
    'Cancelling one of several own orders at a price leaves the others.',
  ],
  reads: ['price', 'selection'],
  changes: ['ticket'],
  panels: ['book', 'trades'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Book.tsx', phone: 'not on the phone' },
  code: [
    'apps/customer/src/next/ui/desk/parts/Book.tsx',
    'apps/customer/src/next/ui/desk/parts/own-here.tsx',
    'apps/customer/src/next/ui/desk/parts/tape-from.ts',
    'apps/customer/src/next/live/market.ts#book',
    'apps/customer/src/next/live/market.ts#prints',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/parts/many-orders.test.tsx',
    'apps/customer/src/next/ui/desk/parts/tape-from.test.ts',
    'apps/customer/src/next/ui/desk/parts/book.test.tsx',
    'apps/customer/tests/real-app/next-tape-venue.pw.mjs',
  ],
} satisfies Feature;
