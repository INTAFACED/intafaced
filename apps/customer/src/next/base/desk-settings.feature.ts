import type { Feature } from '../feature';

export default {
  name: 'Settings and colours',
  called: ['dark mode', 'light mode', 'font size', 'settings', 'theme', 'colours', 'zoom', 'size', 'language', 'currency', 'hide amounts'],
  for: 'Sets the size, colours, language, currency and trading defaults.',
  never: ['A default never changes an order that is already written.', 'Hidden amounts are hidden on every screen and picture.'],
  note: 'The phone has the colours and the eye that hides amounts. The rest is on the desk.',
  reads: ['account'],
  changes: ['setup'],
  does: ['person:set'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Settings.tsx', phone: 'apps/customer/src/next/ui/glass/tuner.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/Settings.tsx',
    'apps/customer/src/next/live/you/settings.ts',
    'apps/customer/src/next/ui/glass/tuner.tsx',
    'apps/customer/src/next/base/size.ts',
  ],
  proof: ['apps/customer/src/next/live/kept.test.ts', 'apps/customer/src/next/ui/again-press.test.tsx'],
} satisfies Feature;
