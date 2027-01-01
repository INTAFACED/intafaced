import type { Feature } from '../../feature';

export default {
  name: 'Ladder of orders',
  called: ['scale in', 'grid of orders', 'ladder', 'scaled orders', 'several limits'],
  for: 'Spreads one size over several limit orders across a price band, reviewed once.',
  never: [
    'Each is an order of its own: its own rules, its own key, its own answer.',
    'They go out in the order in which the price meets them.',
  ],
  reads: ['position', 'price', 'balance', 'rule'],
  changes: ['order', 'ticket'],
  does: ['plug:ladder'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Ladder.tsx', phone: 'apps/customer/src/next/ui/phone/sure.tsx' },
  code: ['apps/customer/src/next/live/orders/ladder.ts#judgeLadder', 'apps/customer/src/next/ui/desk/parts/Ladder.tsx'],
  marks: ['judgeLadder'],
  proof: ['apps/customer/src/next/live/orders/ladder.test.ts', 'apps/customer/src/next/ui/desk/ladder-ui.test.tsx'],
} satisfies Feature;
