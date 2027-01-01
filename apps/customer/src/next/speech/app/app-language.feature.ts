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
    'apps/customer/src/next/speech/chosen.ts',
    'apps/customer/scripts/one-voice.mjs',
  ],
  proof: ['apps/customer/src/next/speech/app/spanish.test.tsx'],
} satisfies Feature;
