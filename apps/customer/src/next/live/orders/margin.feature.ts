import type { Feature } from '../../feature';

export default {
  name: 'Leverage and margin',
  called: ['isolated margin', 'cross margin', 'change leverage', 'leverage', 'margin mode', 'isolated', 'cross', 'add margin'],
  for: 'Sets how much of a trade is borrowed and which money stands behind it, and adds or takes margin.',
  never: [
    'What fits is the exchange’s own answer.',
    'Most never takes more than its review said, and the receipt says what came out.',
    'A change says what it does to the forced close of every trade that shares the money.',
    'A new trade goes at the leverage on the ticket, whichever screen, line or waiting order it comes from.',
  ],
  reads: ['position', 'balance', 'price'],
  changes: ['position', 'balance', 'setup'],
  does: ['plug:leverage', 'plug:margin'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Margin.tsx', phone: 'apps/customer/src/next/ui/phone/forms.tsx#MarginForm' },
  code: [
    'apps/customer/src/next/live/orders/margin.ts',
    'apps/customer/src/next/live/orders/plan.ts',
    'apps/customer/src/next/ui/desk/parts/Margin.tsx',
    'apps/customer/src/next/base/ticket-terms.ts#marginStore',
    'apps/customer/src/next/base/ticket-begins.ts#usualTerms',
  ],
  proof: [
    'apps/customer/src/next/live/orders/margin.test.ts',
    'apps/customer/src/next/ui/columns/margin.test.ts',
    'apps/customer/src/next/ui/desk/margin-edit.test.tsx',
    'apps/customer/tests/real-app/next-leverage-venue.pw.mjs',
  ],
} satisfies Feature;
