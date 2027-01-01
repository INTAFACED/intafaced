import type { Feature } from '../../feature';

export default {
  name: 'What the account says',
  called: ['habits', 'insights', 'the reading', 'patterns'],
  for: 'Finds what somebody’s own trades show that they didn’t know, such as what fees or late exits cost.',
  never: ['Every finding is true for this person’s own trades, with enough of them.'],
  reads: ['result', 'position', 'protection'],
  on: { desktop: 'apps/customer/src/next/ui/glass/read-told.tsx', phone: 'apps/customer/src/next/ui/glass/read-told.tsx' },
  code: [
    'apps/customer/src/next/live/reading/index.ts',
    'apps/customer/src/next/live/reading/habits.ts#KINDS',
    'apps/customer/src/next/ui/glass/read-told.tsx',
  ],
  proof: ['apps/customer/src/next/live/reading/reading.test.ts', 'apps/customer/src/next/ui/first/reading.test.tsx'],
} satisfies Feature;
