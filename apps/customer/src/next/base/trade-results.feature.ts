import type { Feature } from '../feature';

export default {
  name: 'Trade results',
  called: [
    'win rate',
    'average win',
    'average loss',
    'average trade',
    'profit factor',
    'r multiple',
    'risk reward',
    'excursion',
    'results',
    'journal',
    'expectancy',
  ],
  for: 'Win rate, average win and loss, and profit factor of the closed trades, for a time, a market, a setup or a side.',
  never: [
    'A closed trade counts flat to flat, its costs once.',
    'Break-even is neither won nor lost.',
    'Nothing to divide by gives no figure, never 0.',
    'A figure opens exactly the trades it is made of.',
    'Risk is of the first stop: without one there is none.',
    'What isn’t read is named, and fewer than 20 trades say so.',
  ],
  note: 'A borrowed account’s trades hold no funding, and say that.',
  reads: ['result', 'account'],
  code: [
    'apps/customer/src/next/base/trade-results.ts#tradeResults',
    'apps/customer/src/next/ui/desk/parts/Results.tsx',
    'apps/customer/src/next/ui/phone/results.tsx',
    'apps/customer/src/next/ui/glass/activity-best.tsx#Lead',
    'apps/customer/src/next/live/measured.ts',
    'apps/customer/src/next/ui/columns/reach.ts',
  ],
  marks: ['tradeResults', 'periodStart'],
  proof: [
    'apps/customer/src/next/live/measured.test.ts',
    'apps/customer/src/next/base/trade-results.test.ts',
    'apps/customer/src/next/ui/desk/parts/history.test.tsx',
  ],
} satisfies Feature;
