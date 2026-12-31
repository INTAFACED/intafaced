import type { Feature } from '../feature';

export default {
  name: 'Your morning',
  called: ['set up my morning', 'morning setup', 'morning routine', 'prepare my day', 'same morning as yesterday'],
  for: 'Turns one sentence into one page: charts, watchlist, the size a risk gives, alerts, limits and a pause, each to change or take out, set with one press.',
  never: [
    'It never sends an order. A trade of the size it shows goes through its own review.',
    'Nothing is set before the press, and a part that can’t be read holds the press back.',
    'It never makes up a stop: without one it asks.',
  ],
  note: 'It has no engine of its own. Every line is the line that Search reads when that part is typed alone.',
  reads: ['price', 'position', 'order', 'protection', 'account'],
  changes: ['setup', 'alert', 'rule'],
  code: ['apps/customer/src/next/base/command/morning.ts#morningOf', 'apps/customer/src/next/ui/columns/morning.tsx#MorningPage'],
  marks: ['MorningPage'],
  proof: ['apps/customer/src/next/base/command/morning.test.ts'],
} satisfies Feature;
