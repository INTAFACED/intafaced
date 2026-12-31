import type { Feature } from '../../../feature';

export default {
  name: 'Card',
  called: [
    'credit card',
    'spending limit',
    'card controls',
    'monthly limit',
    'debit card',
    'virtual card',
    'card limit',
    'freeze card',
    'tap to pay',
  ],
  for: 'Gives a card that pays from what can be spent, with limits and a freeze.',
  never: [
    'The shop’s yes or no and our books say the same.',
    'An unanswered change is read again, never repeated.',
    'Trying a purchase books nothing.',
  ],
  note: 'svc-money decides what a payment may use; the bank keeps the card’s own rules.',
  reads: ['spendable', 'balance', 'account'],
  changes: ['rule', 'transfer'],
  rooms: ['my/card'],
  code: [
    'apps/customer/src/next/live/rooms/card/index.ts',
    'apps/customer/src/next/ui/rooms/card/laptop.tsx',
    'apps/customer/src/next/ui/rooms/card/phone.tsx',
    'apps/customer/src/next/plug/rooms/card.ts',
    'services/svc-money/src/promises.ts',
    'crates/svc-bank/src',
  ],
  proof: [
    'apps/customer/src/next/ui/rooms/card/form.test.tsx',
    'apps/customer/src/next/ui/rooms/card/card.test.ts',
    'services/svc-money/test/laws.test.ts',
    'crates/svc-bank/tests/cards_own_rules_db.rs',
  ],
} satisfies Feature;
