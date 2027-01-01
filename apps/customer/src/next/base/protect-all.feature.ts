import type { Feature } from '../feature';

export default {
  name: 'Am I protected?',
  called: ['unprotected', 'no stop', 'protect everything', 'bare trades', 'stop cover', 'no auto-sell', 'no auto-close'],
  for: 'Says which open trades no stop closes in time, and sets a fitting stop on all of them with one press.',
  never: [
    'A stop that couldn’t be read is “not checked”, never “none” and never “safe”.',
    'Every screen and every notice says the same about the same trade.',
    'A stop past the liquidation, at it or within 0.1% of it counts as none, and no order goes out with one.',
  ],
  reads: ['position', 'price', 'order'],
  changes: ['protection'],
  does: ['plug:protect all'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Guards.tsx', phone: 'apps/customer/src/next/ui/phone/home.tsx#Needs' },
  code: [
    'apps/customer/src/next/base/bare-trades.ts',
    'apps/customer/src/next/base/cover.ts',
    'apps/customer/src/next/ui/desk/Guards.tsx',
    'apps/customer/src/next/base/worst-day.ts',
  ],
  marks: ['coverOf', 'bareTradesOf'],
  proof: [
    'apps/customer/src/next/base/cover.test.ts',
    'apps/customer/src/next/base/bare-trades.test.ts',
    'apps/customer/src/next/ui/desk/Guards.test.tsx',
  ],
} satisfies Feature;
