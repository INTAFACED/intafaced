import type { Feature } from '../../feature';

export default {
  name: 'More dollars or a fresh start',
  called: ['paper trading', 'demo account', 'demo money', 'reset the demo', 'start over', 'more dollars', 'practice account'],
  for: 'Adds dollars that aren’t real or starts the account afresh, and brings an earlier one back.',
  never: [
    'Added dollars are never profit.',
    'Money on its way belongs to the account it was sent for.',
    'Only where the exchange itself says the money isn’t real.',
  ],
  note: 'The account under the wallet’s address is the active one, earlier ones are kept. Real or not is the exchange’s word: “The real exchange”. Somebody else’s: “Look at a public account”.',
  reads: ['transfer'],
  changes: ['balance', 'account'],
  on: { desktop: 'apps/customer/src/next/ui/you/begin.tsx', phone: 'apps/customer/src/next/ui/you/begin.tsx' },
  code: [
    'apps/customer/src/next/ui/you/begin.tsx',
    'apps/customer/src/next/live/copy/runs.ts',
    'apps/customer/src/next/plug/runs.ts',
    'apps/customer/src/shared/account-stands.ts#accountHeard',
    'packages/venue-practice/src/engine.ts#accountOf',
    'packages/venue-practice/src/runs.ts#holds',
    'packages/venue-practice/src',
  ],
  decides: ['accountHeard', 'holds'],
  proof: [
    'apps/customer/src/features/trade/venue/account-turns.test.ts',
    'apps/customer/src/next/live/copy/runs.test.ts',
    'packages/venue-practice/src/runs.test.ts',
  ],
} satisfies Feature;
