import type { Feature } from '../../../feature';

export default {
  name: 'Payday',
  called: ['pay myself', 'salary', 'weekly payout', 'allowance'],
  for: 'Pays the person a steady amount out of what their trading made.',
  never: [
    'It takes only what can safely leave trading, and never closes a trade for it.',
    'A payout or bill happens once, also after a lost answer.',
    '“Waiting” and “no money” are different answers.',
  ],
  reads: ['spendable', 'result', 'balance', 'position'],
  changes: ['transfer', 'rule'],
  code: [
    'apps/customer/src/next/live/rooms/payday/index.ts',
    'apps/customer/src/next/live/rooms/payday/plan.ts',
    'apps/customer/src/next/ui/rooms/payday/index.tsx',
    'apps/customer/src/next/plug/payday.ts',
  ],
  proof: [
    'apps/customer/src/next/live/rooms/payday/index.test.ts',
    'apps/customer/src/next/live/rooms/payday/plan.test.ts',
    'apps/customer/src/next/ui/rooms/payday/index.test.tsx',
  ],
} satisfies Feature;
