import type { Feature } from '../feature';

export default {
  name: 'Public payment page',
  called: [
    'payment page',
    'pay page',
    'pay by link',
    'payment link page',
    'checkout page',
    'page behind a payment link',
    'stop a subscription',
  ],
  for: 'Lets whoever opens a seller’s link read who is paid, how much and when, and pay without an account.',
  never: [
    'The wallet signs only what the page showed.',
    'Pressed again after a lost answer, it signs nothing more.',
    'No key of a purchase stands in an address or in what is sent.',
    'Money that could still be taken back is not called paid.',
  ],
  reads: ['transfer'],
  changes: ['transfer'],
  on: { desktop: 'apps/customer/src/next/pay-page/page.tsx', phone: 'apps/customer/src/next/pay-page/page.tsx' },
  code: ['apps/customer/src/next/pay-page/page.tsx', 'apps/customer/src/next/pay-page/use-page.ts', 'apps/customer/pay.html'],
  proof: ['apps/customer/src/next/pay-page/page.test.tsx'],
} satisfies Feature;
