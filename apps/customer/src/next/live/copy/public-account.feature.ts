import type { Feature } from '../../feature';

export default {
  name: 'Look at a public account',
  called: ['look at an address', 'watch a wallet', 'copy an account', 'borrowed account', 'practice copy'],
  for: 'Shows any public trading account, and copies it to try things on without real money.',
  never: [
    'Looking can never send, also not what was reviewed before.',
    'A copy, a look and an own account are never mistaken for each other.',
  ],
  reads: ['position', 'order', 'result', 'price'],
  changes: ['account', 'position'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/LookOnly.tsx', phone: 'apps/customer/src/next/ui/first/reading.tsx#FirstHome' },
  code: [
    'apps/customer/src/next/live/copy/index.ts',
    'apps/customer/src/next/live/copy/while-looking.ts',
    'apps/customer/src/next/ui/desk/parts/LookOnly.tsx',
  ],
  proof: [
    'apps/customer/src/next/live/copy/copy.test.ts',
    'apps/customer/src/next/live/copy/while-looking.test.ts',
    'apps/customer/src/next/live/copy/visitor.test.ts',
    'apps/customer/src/next/live/copy/two-tabs.test.ts',
  ],
} satisfies Feature;
