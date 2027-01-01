import type { Feature } from '../../feature';

export default {
  name: 'First visit',
  called: ['onboarding', 'welcome', 'start', 'new user', 'visitor'],
  for: 'Lets somebody new see a real market and what a trade would risk, before they sign up.',
  never: ['It never looks as if the visitor had money or trades.', 'What they set up before signing in is still there after.'],
  reads: ['price', 'account'],
  changes: ['ticket', 'setup'],
  on: { desktop: 'apps/customer/src/next/ui/first/welcome.tsx', phone: 'apps/customer/src/next/ui/first/welcome.tsx' },
  code: [
    'apps/customer/src/next/ui/first/welcome.tsx',
    'apps/customer/src/next/ui/first/risk.tsx',
    'apps/customer/src/next/ui/first/own.ts',
    'apps/customer/src/next/ui/you/begin.tsx',
  ],
  proof: [
    'apps/customer/src/next/ui/first/risk.test.tsx',
    'apps/customer/src/next/ui/first/own.test.ts',
    'apps/customer/src/next/ui/you/begin.test.tsx',
    'apps/customer/tests/real-app/next-start.pw.mjs',
  ],
} satisfies Feature;
