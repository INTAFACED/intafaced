import type { Feature } from '../feature';

export default {
  name: 'Trade results',
  called: ['win rate', 'average win', 'average loss', 'average trade', 'profit factor', 'results', 'journal', 'expectancy'],
  for: 'Win rate, average win and loss, and profit factor of the closed trades, for a time, a market, a setup or a side.',
  never: [
    'Only a closed trade counts, flat to flat, with its costs once.',
    'A break-even trade counts, as neither won nor lost.',
    'Nothing to divide by gives no figure, never 0.',
    'A figure opens exactly the trades it is made of.',
    'What isn’t read is named, and fewer than 20 trades say so.',
  ],
  note: 'A borrowed account’s trades hold no funding, and say that.',
  reads: ['result', 'account'],
  code: [
    'apps/customer/src/next/base/trade-results.ts#tradeResults',
    'apps/customer/src/next/ui/desk/parts/Results.tsx',
    'apps/customer/src/next/ui/phone/results.tsx',
    'apps/customer/src/next/ui/glass/activity-best.tsx#Lead',
  ],
  marks: ['tradeResults', 'periodStart'],
  proof: ['apps/customer/src/next/base/trade-results.test.ts', 'apps/customer/src/next/ui/desk/parts/history.test.tsx'],
} satisfies Feature;
