import type { Feature } from '../../../feature';

export default {
  name: 'Exposure',
  called: ['portfolio risk', 'net exposure', 'open risk', 'stress test'],
  for: 'Adds up what all open trades risk together: net exposure, loss to the stops and a shared shock.',
  never: ['An order that only closes adds no exposure.', 'Without a fresh rate the sum is left out, not guessed.'],
  reads: ['position', 'protection', 'price', 'order', 'balance'],
  changes: ['selection'],
  panels: ['exposure'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Exposure.tsx', phone: 'not on the phone' },
  code: [
    'apps/customer/src/next/ui/desk/parts/Exposure.tsx',
    'apps/customer/src/next/ui/desk/parts/PortfolioRisk.tsx',
    'apps/customer/src/next/ui/desk/parts/portfolio-risk-sums.ts',
  ],
  proof: ['apps/customer/src/next/ui/desk/parts/portfolio-risk.test.tsx'],
} satisfies Feature;
