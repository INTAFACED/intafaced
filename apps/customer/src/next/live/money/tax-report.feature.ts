import type { Feature } from '../../feature';

export default {
  name: 'Tax report',
  called: ['tax report', 'taxes', 'year file', 'purchase date', 'tax currency'],
  for: 'Gives each year as a file: every coin sold with its purchases, every futures trade, and how both come to the app’s figures.',
  never: [
    'An unknown cost or purchase date is said, never zero.',
    'The app’s own results stand in the file unchanged.',
    'No file without the rates somebody asked for.',
    'It gives figures, no advice.',
  ],
  note: 'Coins moved between places come without their cost. Average cost is the app’s own; first in, first out is only in the file.',
  reads: ['result', 'transfer'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/columns/taxes.tsx', phone: 'apps/customer/src/next/ui/columns/taxes.tsx' },
  code: [
    'apps/customer/src/next/live/money/lots.ts',
    'apps/customer/src/next/live/money/tax-file.ts',
    'apps/customer/src/next/base/tax-words.ts',
    'packages/contracts/src/trade-day-rates-procedures.ts',
    'services/svc-trade/src/market-facts/day-rates.ts',
  ],
  proof: [
    'apps/customer/src/next/live/money/tax-file.test.ts',
    'apps/customer/src/next/ui/columns/taxes.test.tsx',
    'services/svc-trade/src/market-facts/day-rates.test.ts',
  ],
} satisfies Feature;
