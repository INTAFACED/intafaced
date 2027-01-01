import type { Feature } from '../../feature';

export default {
  name: 'Phone',
  called: ['mobile', 'ios', 'android', 'phone app', 'small screen'],
  for: 'Gives the whole product a phone’s own screens, with one hand and one dock.',
  never: ['A sum or a word is the one the big screen has.', 'What the phone doesn’t have is said, never missing without a word.'],
  reads: ['position', 'protection', 'order', 'balance', 'price', 'account'],
  changes: ['ticket'],
  on: { desktop: 'not on the desktop', phone: 'apps/customer/src/next/ui/phone/index.tsx' },
  code: ['apps/customer/src/next/ui/phone/index.tsx', 'apps/customer/src/next/ui/phone/dock.tsx', 'apps/mobile/capacitor.config.js'],
  proof: ['apps/customer/src/next/ui/phone/home.test.tsx', 'apps/customer/tests/real-app/next-phone-venue.pw.mjs'],
} satisfies Feature;
