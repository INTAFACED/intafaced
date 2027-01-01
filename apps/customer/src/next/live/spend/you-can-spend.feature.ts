import type { Feature } from '../../feature';

export default {
  name: 'You can spend',
  called: ['spendable', 'how much can i spend', 'spending money'],
  for: 'Says how much can be spent now without touching a trade, a bill or safe money.',
  never: [
    'It is asked again when the payment is made, even if the figure looks the same.',
    'What can’t be read or is old makes it smaller or unknown, never larger.',
    'What can go now is worked out only in base/spend-now.ts, for every screen.',
    'What may leave trading is one amount everywhere.',
    'What is signed away in a link or a due payment is never in it.',
  ],
  reads: ['balance', 'position', 'protection', 'order', 'price'],
  changes: ['spendable'],
  on: { desktop: 'apps/customer/src/next/ui/spend/glass.tsx', phone: 'apps/customer/src/next/ui/spend/phone.tsx' },
  code: [
    'packages/spendable/src',
    'apps/customer/src/next/live/spend/index.ts',
    'apps/customer/src/next/live/spend/follows.ts',
    'apps/customer/src/next/live/spend/plug.ts',
    'apps/customer/src/next/live/money/spared.ts',
    'apps/customer/src/next/base/spend-now.ts',
    'apps/customer/src/next/ui/spend/said.ts',
    'apps/customer/src/next/ui/spend/glass.tsx',
    'apps/customer/src/next/ui/spend/phone.tsx',
  ],
  proof: [
    'apps/customer/src/next/ui/spend/one-figure.test.tsx',
    'apps/customer/src/next/live/spend/spend.test.ts',
    'apps/customer/src/next/live/spend/follows.test.ts',
    'apps/customer/src/next/live/money/spared.test.ts',
    'apps/customer/src/next/ui/spend/spend.test.tsx',
    'apps/customer/tests/real-app/next-spending-venue.pw.mjs',
  ],
} satisfies Feature;
