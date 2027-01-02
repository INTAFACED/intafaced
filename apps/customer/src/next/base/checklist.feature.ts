import type { Feature } from '../feature';

export default {
  name: 'Checklist before a trade',
  called: ['checklist', 'pre-trade checklist', 'my rules before a trade', 'trading plan', 'discipline'],
  for: 'Somebody’s own lines to tick in the review of an order that adds risk.',
  never: [
    'It never holds up a close, a stop, a take profit or a cancel.',
    'A tick counts for one review.',
    'What was ticked is only read by its person, and stands beside no other trade.',
  ],
  note: 'If they choose so, the order waits for it, and one-click opens its review. Our service doesn’t check it.',
  reads: ['ticket', 'setup'],
  changes: ['setup'],
  on: { desktop: 'apps/customer/src/next/ui/desk/checklist.tsx', phone: 'apps/customer/src/next/ui/columns/checklist-edit.tsx' },
  code: [
    'apps/customer/src/next/base/checklist.ts#addsRisk',
    'apps/customer/src/next/base/use-checklist.ts#useChecklist',
    'apps/customer/src/next/ui/columns/checklist.tsx#Checklist',
    'apps/customer/src/next/ui/columns/checklist-edit.tsx#ChecklistEdit',
    'apps/customer/src/next/ui/desk/checklist.tsx',
    'apps/customer/src/next/base/trade-checks.ts#checkedOf',
    'apps/customer/src/next/live/checks.ts',
    'apps/customer/src/next/ui/columns/keep-ticks.ts',
    'services/svc-trade/src/venue/trade-checks.ts#SqlTradeChecksStore',
  ],
  marks: ['TRADE_CHECKS_KEEP', 'TRADE_CHECKS_LIST', 'useChecklist', 'checksFirst', 'checklistOf'],
  proof: [
    'apps/customer/src/next/base/checklist.test.tsx',
    'apps/customer/src/next/base/trade-checks.test.ts',
    'services/svc-trade/src/venue/trade-checks.sql.test.ts',
  ],
} satisfies Feature;
