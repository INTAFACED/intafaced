import type { Feature } from '../feature';

export default {
  name: 'First order',
  called: ['first order', 'first trade', 'first buy', 'how much to buy'],
  for: 'Somebody’s very first order asks how much to buy, with its stop set and what it loses there in one sentence.',
  never: [
    'Only for whoever provably never ordered. Unread or old history proves nothing.',
    'The short form hides nothing that stands in the order.',
    'It goes the way of every other order, through the same review with all its figures.',
  ],
  note: 'A late answer about their history doesn’t change the form once they typed. A stranger reads the loss before fees.',
  reads: ['account', 'price', 'balance'],
  changes: ['ticket'],
  on: {
    desktop: 'apps/customer/src/next/ui/glass/stage-forms.tsx#TradeForm',
    phone: 'apps/customer/src/next/ui/phone/forms.tsx#TradeForm',
  },
  code: [
    'apps/customer/src/next/base/use-loss-unit.ts#useLossUnit',
    'apps/customer/src/next/base/first-order.ts#firstAmounts',
    'apps/customer/src/next/base/never-ordered.ts#useNeverOrdered',
    'apps/customer/src/next/base/never-ordered.ts#useStranger',
    'apps/customer/src/next/ui/columns/first-review.tsx',
    'apps/customer/src/next/live/orders/stranger.ts',
    'apps/customer/src/next/ui/glass/stage-forms.tsx#TradeForm',
    'apps/customer/src/next/ui/phone/forms.tsx#TradeForm',
    'apps/customer/src/next/ui/desk/parts/plan.ts',
    'apps/customer/src/next/ui/desk/parts/Ticket.tsx',
  ],
  decides: ['useLossUnit', 'firstAmounts', 'useNeverOrdered', 'useStranger'],
  proof: [
    'apps/customer/src/next/ui/glass/first-order.test.tsx',
    'apps/customer/src/next/ui/phone/first-order.test.tsx',
    'apps/customer/src/next/ui/columns/first-review.test.tsx',
    'apps/customer/src/next/live/orders/stranger.test.ts',
    'apps/customer/src/next/ui/desk/parts/loss-unit.test.tsx',
  ],
} satisfies Feature;
