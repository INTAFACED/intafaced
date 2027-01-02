import type { Feature } from '../feature';

export default {
  name: 'Big dates',
  called: ['economic calendar', 'fed meeting', 'cpi', 'inflation date', 'jobs report', 'rate decision', 'events'],
  for: 'Says when rate decisions, inflation, jobs and oil inventories are published.',
  never: [
    'A mark never says that the price moved for it.',
    'Beside “Can I walk away?” it never changes the verdict.',
    'A moved date, a source that couldn’t be read and a changed schedule are said.',
    'No request to a publisher carries our name.',
  ],
  note: '`big-dates-known.ts` names each source and its permission. Inflation and jobs come from a yearly list: add the next one each autumn.',
  reads: ['price', 'position', 'order'],
  on: { desktop: 'apps/customer/src/next/ui/columns/dates.tsx#Dates', phone: 'apps/customer/src/next/ui/columns/dates.tsx#NextDate' },
  code: [
    'services/svc-trade/src/market-facts/big-dates-known.ts',
    'services/svc-trade/src/market-facts/big-dates.ts',
    'packages/contracts/src/trade-big-dates-procedures.ts',
    'apps/customer/src/next/base/big-dates.ts',
    'apps/customer/src/next/base/command/dates-asked.ts',
    'apps/customer/src/next/live/big-dates.ts',
    'apps/customer/src/next/live/risk/dates-ahead.ts',
    'apps/customer/src/next/base/command/date-said.ts',
  ],
  marks: ['aheadWords', 'datesAsked'],
  proof: [
    'services/svc-trade/src/market-facts/big-dates.test.ts',
    'apps/customer/src/next/base/big-dates.test.ts',
    'apps/customer/src/next/ui/columns/dates.test.tsx',
    'apps/customer/src/next/live/risk/dates-ahead.test.ts',
    'apps/customer/src/next/base/command/date-said.test.ts',
  ],
} satisfies Feature;
