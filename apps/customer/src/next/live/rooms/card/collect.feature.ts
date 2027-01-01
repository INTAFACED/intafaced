import type { Feature } from '../../../feature';
export default {
  name: 'Metal card collection',
  called: ['physical card', 'order a card', 'activate a card', 'replace a card'],
  for: 'Order a test card for collection and use it with the limits and freeze you already have.',
  never: ['The printed code stays out of receipts and order answers.', 'A replacement starts with a new order.'],
  note: 'The test maker has no address. Activation permits a metal purchase on the existing card.',
  reads: ['account', 'spendable'],
  changes: ['rule', 'transfer'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/card/collect.tsx', phone: 'apps/customer/src/next/ui/rooms/card/collect.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/card/collect.tsx',
    'apps/customer/src/next/live/rooms/card/index.ts',
    'packages/pretend-rails/src/maker.mjs',
    'tooling/scripts/collect-card.mjs',
    'crates/svc-bank/src/cards/network/bill.rs#collection',
  ],
  proof: [
    'packages/pretend-rails/src/maker.test.mjs',
    'packages/pretend-rails/src/issuer.test.mjs',
    'crates/svc-bank/tests/card_moves_db.rs',
  ],
} satisfies Feature;
