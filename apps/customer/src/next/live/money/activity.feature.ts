import type { Feature } from '../../feature';

export default {
  name: 'Activity and results',
  called: [
    'trading journal',
    'tax report',
    'profit and loss',
    'performance history',
    'export trades',
    'activity',
    'pnl',
    'profit',
    'calendar',
    'statement',
    'year file',
    'taxes',
    'history of money',
  ],
  for: 'Tells what happened to the money, line by line, and what each day, market and year made after costs.',
  never: ['A sum is exactly the lines that are shown.', 'Money that came in is no profit.', 'A month that is over never changes.'],
  reads: ['result', 'balance', 'transfer'],
  changes: ['result'],
  rooms: ['activity', 'results', 'journal'],
  code: [
    'apps/customer/src/next/live/money/activity.ts',
    'apps/customer/src/next/live/money/months.ts',
    'apps/customer/src/next/ui/glass/activity.tsx',
    'apps/customer/src/next/ui/phone/room-activity.tsx',
    'apps/customer/src/next/ui/columns/taxes.tsx',
    'services/svc-trade/src/statements',
  ],
  proof: [
    'apps/customer/src/next/live/money/activity.test.ts',
    'apps/customer/src/next/live/money/months.test.ts',
    'apps/customer/src/next/ui/fees-week.test.tsx',
    'apps/customer/tests/real-app/next-profit-venue.pw.mjs',
  ],
} satisfies Feature;
