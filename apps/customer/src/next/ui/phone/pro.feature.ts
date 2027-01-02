import type { Feature } from '../../feature';

export default {
  name: 'Pro on the phone',
  called: ['pro', 'pro mode', 'advanced mode', 'phone order book', 'phone ladder', 'phone slippage', 'left handed'],
  for: 'The order book beside the order on the phone, with every kind of order the desk has.',
  never: [
    'A touch on the book only fills a price in. Only a review or one-click trading’s hold sends.',
    'It works out no figure itself: it is the desk’s ticket.',
    'No price, stop or target goes from Long to Short.',
  ],
  note: 'One switch in the order page, remembered with the account. Its files come only once it is on.',
  reads: ['position', 'protection', 'order', 'price', 'balance', 'permission', 'rule', 'setup'],
  changes: ['ticket', 'setup'],
  on: { desktop: 'not on the desktop', phone: 'apps/customer/src/next/ui/phone/pro.tsx' },
  code: [
    'apps/customer/src/next/ui/phone/pro.tsx',
    'apps/customer/src/next/ui/phone/pro-book.tsx',
    'apps/customer/src/next/ui/phone/pro-hold.tsx',
    'apps/customer/src/next/ui/phone/pro-slip.tsx',
    'apps/customer/src/next/ui/phone/pro-way.ts',
  ],
  proof: ['apps/customer/src/next/ui/phone/pro.test.tsx', 'apps/customer/tests/real-app/next-hl-phone-venue.pw.mjs'],
} satisfies Feature;
