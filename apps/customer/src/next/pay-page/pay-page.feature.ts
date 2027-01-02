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
    'No purchase key stands in an address or in what is sent.',
    'Their own wallet sends only what they signed.',
    'Nobody pays where link or signature name another address, nor real money where the link names none.',
    'Money that can be taken back isn’t called paid.',
  ],
  reads: ['transfer'],
  changes: ['transfer'],
  on: { desktop: 'apps/customer/src/next/pay-page/page.tsx', phone: 'apps/customer/src/next/pay-page/page.tsx' },
  code: ['apps/customer/src/next/pay-page/page.tsx', 'apps/customer/src/next/pay-page/use-page.ts', 'apps/customer/pay.html'],
  proof: ['apps/customer/src/next/pay-page/page.test.tsx', 'apps/customer/src/next/pay-page/own-wallet.test.tsx'],
} satisfies Feature;
