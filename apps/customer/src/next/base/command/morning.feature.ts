import type { Feature } from '../../feature';

export default {
  name: 'Your morning',
  called: ['set up my morning', 'morning setup', 'morning routine', 'prepare my day', 'same morning as yesterday'],
  for: 'Turns one sentence into one page of charts, watchlist, sizes, alerts, limits and a pause, set with one press.',
  never: ['It never sends an order.', 'A part that can’t be read holds the press back.', 'It never makes up a stop.'],
  note: 'Every line is what Search reads when that part is typed alone. Search offers the page by itself before noon and the first trade of the day, when nothing is open or waiting, until it was set that day.',
  reads: ['price', 'position', 'order', 'protection', 'account'],
  changes: ['setup', 'alert', 'rule'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Morning.tsx', phone: 'apps/customer/src/next/ui/columns/morning-is.tsx' },
  code: [
    'apps/customer/src/next/base/command/morning-said.ts#morningRow',
    'apps/customer/src/next/base/command/morning.ts#morningOf',
    'apps/customer/src/next/ui/columns/morning.tsx#MorningPage',
    'apps/customer/src/next/base/command/suggestion.ts#suggestionFor',
    'apps/customer/src/next/base/command/suggested.ts#suggested',
  ],
  marks: ['MorningPage'],
  proof: ['apps/customer/src/next/base/command/morning.test.ts', 'apps/customer/src/next/base/command/suggestion.test.ts'],
} satisfies Feature;
