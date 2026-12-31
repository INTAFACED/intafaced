import type { Feature } from '../feature';

export default {
  name: 'Ten recorded minutes',
  called: ['recorded trade', 'demo trade', 'first trade without an account'],
  for: 'Lets anybody take over a real recorded trade and see the ten minutes that followed.',
  never: ['It is said whose money and which hour it is.', 'Nothing in it can reach an account.'],
  reads: ['price'],
  on: { desktop: 'apps/customer/src/next/ui/desk/recorded/Hour.tsx', phone: 'apps/customer/src/next/ui/phone/ten/room.tsx' },
  code: [
    'apps/customer/src/next/base/recorded.ts',
    'apps/customer/src/next/ui/desk/recorded/Hour.tsx',
    'apps/customer/src/next/ui/phone/ten/room.tsx',
  ],
  proof: ['apps/customer/src/next/base/recorded.test.ts', 'apps/customer/src/next/ui/desk/recorded/steps.test.ts'],
} satisfies Feature;
