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
    'Pressed again, it signs nothing more.',
    'No key of a purchase stands in an address or in what is sent.',
    'Their own wallet sends only what they signed.',
    'Nobody pays where the seller’s link or signature names another address, nor real money by a link that names none.',
    'Money that could still be taken back is not called paid.',
  ],
  reads: ['transfer'],
  changes: ['transfer'],
  on: { desktop: 'apps/customer/src/next/pay-page/page.tsx', phone: 'apps/customer/src/next/pay-page/page.tsx' },
  code: ['apps/customer/src/next/pay-page/page.tsx', 'apps/customer/src/next/pay-page/use-page.ts', 'apps/customer/pay.html'],
  proof: ['apps/customer/src/next/pay-page/page.test.tsx', 'apps/customer/src/next/pay-page/own-wallet.test.tsx'],
} satisfies Feature;
