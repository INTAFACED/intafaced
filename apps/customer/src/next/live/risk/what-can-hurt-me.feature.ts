import type { Feature } from '../../feature';

export default {
  name: 'What can hurt me?',
  called: ['liquidation price', 'portfolio danger', 'risk', 'dangers', 'liquidation', 'forced close', 'worst case', 'crash'],
  for: 'Names the dangers in the account, worst first: how far the price has to go and what it costs.',
  never: [
    'An estimate is never called a guarantee.',
    'What nobody can tell is said, and has no cost.',
    'Trades that share a margin are one sum.',
  ],
  reads: ['position', 'protection', 'order', 'price', 'balance'],
  on: { desktop: 'apps/customer/src/next/ui/glass/home.tsx', phone: 'apps/customer/src/next/ui/phone/home.tsx' },
  code: [
    'apps/customer/src/next/live/risk/dangers.ts',
    'apps/customer/src/next/live/risk/margin.ts',
    'apps/customer/src/next/live/risk/suppose.ts',
    'apps/customer/src/next/ui/safe/picture.tsx',
    'apps/customer/src/next/ui/glass/home.tsx',
  ],
  proof: [
    'apps/customer/src/next/live/risk/risk.test.ts',
    'apps/customer/src/next/live/risk/margin.test.ts',
    'apps/customer/tests/real-app/next-risk-venue.pw.mjs',
  ],
} satisfies Feature;
