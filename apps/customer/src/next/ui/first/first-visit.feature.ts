import type { Feature } from '../../feature';

export default {
  name: 'First visit',
  called: ['onboarding', 'welcome', 'start', 'new user', 'visitor'],
  for: 'A stranger begins at two doors, before they sign up: a small first buy with its stop, or the desk and the markets.',
  never: [
    'It never looks as if the visitor had money or trades.',
    'What they set up before signing in is still there after.',
    'Whoever takes one door can still take the other. No tour.',
  ],
  reads: ['price', 'account'],
  changes: ['ticket', 'setup'],
  on: { desktop: 'apps/customer/src/next/ui/first/welcome.tsx', phone: 'apps/customer/src/next/ui/first/welcome.tsx' },
  code: [
    'apps/customer/src/next/ui/first/doors.tsx#useDoorsOn',
    'apps/customer/src/next/ui/first/with-stop.tsx',
    'apps/customer/src/next/ui/first/welcome.tsx',
    'apps/customer/src/next/ui/first/risk.tsx',
    'apps/customer/src/next/ui/first/own.ts',
    'apps/customer/src/next/ui/you/begin.tsx',
  ],
  decides: ['useDoorsOn'],
  proof: [
    'apps/customer/src/next/ui/first/stays.test.tsx',
    'apps/customer/src/next/ui/first/risk.test.tsx',
    'apps/customer/src/next/ui/first/own.test.ts',
    'apps/customer/src/next/ui/you/begin.test.tsx',
    'apps/customer/tests/real-app/next-start.pw.mjs',
  ],
} satisfies Feature;
