import type { Feature } from '../../../feature';

export default {
  name: 'Order book and trades',
  called: ['orderbook', 'level 2', 'ladder dom', 'book', 'order book', 'tape', 'prints', 'dom', 'time and sales'],
  for: 'Shows what waits in the market and what just traded. A press on a price puts it in the order.',
  never: ['A press sets a price, never a size and never an order.', 'A quiet tape shows its age.'],
  reads: ['price', 'selection'],
  changes: ['ticket'],
  panels: ['book', 'trades'],
  code: [
    'apps/customer/src/next/ui/desk/parts/Book.tsx',
    'apps/customer/src/next/live/market.ts#book',
    'apps/customer/src/next/live/market.ts#prints',
  ],
  proof: ['apps/customer/src/next/ui/desk/parts/book.test.tsx', 'apps/customer/tests/real-app/next-tape-venue.pw.mjs'],
} satisfies Feature;
