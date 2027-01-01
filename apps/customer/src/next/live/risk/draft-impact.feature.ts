import type { Feature } from '../../feature';

export default {
  name: 'What an order does to the rest',
  called: ['order impact', 'what kills me', 'bills safety'],
  for: 'Shows, while an order is written, what it does to every other trade and to coming bills.',
  never: ['It counts exactly, and says nothing where a figure is missing.'],
  reads: ['ticket', 'position', 'protection', 'balance', 'price', 'spendable'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Ticket.tsx', phone: 'apps/customer/src/next/ui/phone/forms.tsx#TradeForm' },
  code: [
    'apps/customer/src/next/live/risk/draft-impact.ts',
    'apps/customer/src/next/live/risk/impact-adapter.ts',
    'apps/customer/src/next/live/risk/bills.ts',
    'apps/customer/src/next/base/draft-impact-words.ts',
  ],
  marks: ['draftImpact'],
  proof: ['apps/customer/src/next/live/risk/draft-impact.test.ts', 'apps/customer/src/next/live/risk/bills.test.ts'],
} satisfies Feature;
