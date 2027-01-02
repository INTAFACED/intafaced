import type { Feature } from '../../feature';

export default {
  name: 'The app in Spanish',
  called: ['spanish', 'español', 'language', 'idioma', 'translation'],
  for: 'Somebody who reads only Spanish comes by a leader’s link, signs in, trades, sets a stop and closes.',
  never: [
    'Amounts, prices, coins and dates stay exact.',
    'A button that moves money says the same in both languages.',
    'A text without Spanish stays English, whole, and turns no check red.',
    'English downloads nothing of it.',
    'An order typed in Spanish is never turned into another.',
  ],
  note: '`node scripts/spanish-left.mjs` lists what has no Spanish. Without a choice the browser’s own language decides.',
  reads: [],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/door/index.tsx', phone: 'apps/customer/src/next/ui/you/parts.tsx' },
  code: [
    'apps/customer/src/next/speech/app/jsx.ts',
    'apps/customer/src/next/speech/app/says.ts',
    'apps/customer/src/next/speech/app/follow.ts',
    'apps/customer/src/next/speech/app/spanish/index.ts',
    'apps/customer/src/next/speech/app/spanish/ahead.ts',
    'apps/customer/src/next/speech/app/spanish/typed.ts',
    'apps/customer/src/next/speech/app/spanish/order.ts',
    'apps/customer/src/next/speech/app/spanish/asked.ts',
    'apps/customer/src/next/base/command/heard.ts',
    'apps/customer/src/next/speech/chosen.ts',
    'apps/customer/scripts/one-voice.mjs',
  ],
  proof: ['apps/customer/src/next/speech/app/spanish.test.tsx', 'apps/customer/src/next/speech/app/spanish-search.test.ts'],
} satisfies Feature;
