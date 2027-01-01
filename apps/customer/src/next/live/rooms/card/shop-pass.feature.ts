import type { Feature } from '../../../feature';

export default {
  name: 'Shop pass',
  called: ['gift card', 'shop voucher', 'pass at checkout'],
  for: 'Buy a book at a shop that takes a pass instead of a card, then return it for a refund.',
  never: ['A pass pays once and only at its face value.', 'The code stays at the till.', 'No usable pass means no collection.'],
  note: 'The same card journal holds the price, collects or releases it, and returns the original purchase.',
  reads: ['spendable', 'account'],
  changes: ['transfer'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/card/shop-pass.tsx', phone: 'apps/customer/src/next/ui/rooms/card/shop-pass.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/card/shop-pass.tsx',
    'apps/customer/src/next/live/rooms/card/try.ts',
    'packages/pretend-rails/src/supplier.mjs',
    'crates/svc-bank/src/cards/network/bill/worker.rs',
  ],
  proof: [
    'packages/pretend-rails/src/supplier.test.mjs',
    'packages/pretend-rails/src/issuer.test.mjs',
    'apps/customer/src/next/live/rooms/card/trial.test.ts',
  ],
} satisfies Feature;
