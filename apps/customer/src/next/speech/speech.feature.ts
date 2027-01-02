import type { Feature } from '../feature';

export default {
  name: 'Dollar shop in Spanish',
  called: ['spanish', 'español', 'language switch', 'translation', 'typed amount', 'amount in words'],
  for: 'A shop chooses its name, takes a payment, gives back and pays suppliers in Spanish, and its customer and whoever opens a link read the same.',
  never: [
    'In Spanish every amount names dollars.',
    'An amount that can be read two ways is asked, never guessed.',
    'What a typed amount means stands there in words before anything opens or goes.',
    'A new sentence of the shop doesn’t compile without its Spanish one.',
  ],
  note: 'Memberships, invoices and the rest of the app stay English.',
  reads: [],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/till/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/till/phone.tsx' },
  code: [
    'apps/customer/src/next/speech/sentences.ts',
    'apps/customer/src/next/speech/speech.ts',
    'apps/customer/src/next/speech/amount.ts',
    'apps/customer/src/next/speech/dollars.ts',
    'apps/customer/src/next/speech/lang.ts',
    'apps/customer/src/next/ui/pay/brought.ts',
  ],
  proof: [
    'apps/customer/src/next/speech/amount.test.ts',
    'apps/customer/src/next/speech/sentences.test.ts',
    'apps/customer/src/next/speech/shop.test.tsx',
    'apps/customer/src/next/speech/around.test.tsx',
    'apps/customer/src/next/pay-page/spanish.test.tsx',
  ],
} satisfies Feature;
