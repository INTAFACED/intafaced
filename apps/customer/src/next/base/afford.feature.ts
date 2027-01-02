import type { Feature } from '../feature';

export default {
  name: 'Can I afford this?',
  called: ['afford', 'can I afford it', 'affordable', 'rent at risk'],
  for: 'Says in the review of a trade what it loses at its stop, what all trades could lose together, and what that leaves for the bills due next.',
  never: [
    'Losses are rounded up and what is left down.',
    'Where a trade has no full stop, or money can’t be read, it says that.',
    'A bill is called covered only when what can leave trading reaches it.',
    'It is shown before sending and stops nobody.',
  ],
  note: 'No figure of its own.',
  reads: ['position', 'protection', 'balance', 'spendable', 'account'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/desk/Review.tsx', phone: 'apps/customer/src/next/ui/phone/sure.tsx' },
  code: ['apps/customer/src/next/base/afford.ts#afford', 'apps/customer/src/next/ui/columns/afford.tsx#Affords'],
  marks: ['Affords'],
  proof: ['apps/customer/src/next/base/afford.test.ts', 'apps/customer/src/next/ui/columns/afford.test.tsx'],
} satisfies Feature;
