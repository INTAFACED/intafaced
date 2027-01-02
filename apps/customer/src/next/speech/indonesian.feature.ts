import type { Feature } from '../feature';

export default {
  name: 'Rupiah shop in Indonesian',
  called: ['indonesian', 'bahasa indonesia', 'bahasa', 'toko', 'kasir', 'struk', 'language switch'],
  for: 'An owner and a cashier who read no English run a whole shift in rupiah, from signing in to closing the day.',
  never: [
    'The amounts are the same in both languages.',
    '“45.000” is forty-five thousand.',
    'What can be read two ways is refused.',
    'What people typed is never translated.',
    'A new sentence of the shop doesn’t compile without its Indonesian one.',
  ],
  note: 'A guest’s paying screen has Indonesian too. The rest of the app, its mails and the dollar shop have none.',
  reads: [],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/shop/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/shop/phone.tsx' },
  code: [
    'apps/customer/src/next/speech/indonesian.ts',
    'apps/customer/src/next/speech/in-rupiah.tsx',
    'apps/customer/src/next/speech/app/indonesian/index.ts',
    'apps/customer/src/next/base/rupiah.ts',
    'apps/customer/src/next/ui/rooms/shop/receipt.tsx',
  ],
  proof: ['apps/customer/src/next/speech/indonesian.test.tsx'],
} satisfies Feature;
