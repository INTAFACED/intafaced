import type { Feature } from '../../feature';

export default {
  name: 'Turn a trade around',
  called: ['reverse', 'flip'],
  for: 'Closes the whole trade and opens the same size on the other side.',
  never: ['The close goes first, and only closes. The other side opens only when nothing is open any more, its stop signed with it.'],
  reads: ['position', 'price', 'permission', 'rule'],
  changes: ['position', 'order', 'protection'],
  keys: ['Reverse position'],
  does: ['plug:flip'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Ledger.tsx#flip', phone: 'apps/customer/src/next/ui/phone/coin.tsx#flip' },
  code: ['apps/customer/src/next/live/orders/turn.ts'],
  proof: [
    'apps/customer/src/next/live/orders/orders.test.ts',
    'apps/customer/src/next/ui/phone/reverse.test.tsx',
    'apps/customer/tests/real-app/next-turn-venue.pw.mjs',
  ],
} satisfies Feature;
