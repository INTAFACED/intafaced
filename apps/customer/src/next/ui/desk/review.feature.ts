import type { Feature } from '../../feature';

export default {
  name: 'The one review',
  called: ['order review', 'fees before sending', 'slippage', 'review', 'confirm', 'sure'],
  for: 'Shows exactly what will be sent and what it costs, and sends that once, from every way in.',
  never: [
    'Nothing is sent that wasn’t shown. A changed price, account or size asks again.',
    'One press is one order: a lost answer is found out, never sent again.',
  ],
  note: 'The ways around it: holding Close or Half on a position’s row, and one-click trading.',
  reads: ['ticket', 'price', 'permission', 'account', 'rule'],
  changes: ['order', 'position'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Review.tsx', phone: 'apps/customer/src/next/ui/phone/sure.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/Review.tsx',
    'apps/customer/src/next/ui/phone/sure.tsx',
    'apps/customer/src/next/ui/glass/stage-sure.tsx',
    'apps/customer/src/next/live/orders/pressed.ts',
  ],
  proof: [
    'apps/customer/src/next/live/orders/two-reviews.test.ts',
    'apps/customer/src/next/one-verdict.test.tsx',
    'apps/customer/src/next/ui/glass/stage-sure.test.tsx',
  ],
} satisfies Feature;
