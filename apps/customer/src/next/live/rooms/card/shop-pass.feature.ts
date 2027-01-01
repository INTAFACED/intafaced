import type { Feature } from '../../../feature';

export default {
  name: 'Shop pass',
  called: ['gift card', 'shop voucher', 'pass at checkout'],
  for: 'Pays a shop that doesn’t take us: the price at its till becomes a pass out of the own wallet, with a code the till reads.',
  never: [
    'A pass costs exactly what it is worth, and is paid once.',
    'Without an exact pass, the nearest ones say what is still to pay or what stays, to the cent, before the yes.',
    'No code, or no answer: the dollars go back to the same wallet, once, and a late code is never shown.',
    'A code is shown only to whoever bought it, and not while their account is frozen.',
    'A code that was read stays in the page without a connection, and goes when they sign out.',
  ],
  note: 'What is left is what its owner says: no till tells us, and no money follows from it. The first trial, a book paid from Spending, stays in Card for whoever bought it.',
  reads: ['spendable', 'account'],
  changes: ['transfer'],
  rooms: ['my/passes'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/passes/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/passes/phone.tsx' },
  code: [
    'apps/customer/src/next/live/rooms/passes/index.ts',
    'apps/customer/src/next/ui/rooms/passes/parts.tsx',
    'services/svc-personal-pay/src/passes/index.ts',
    'packages/personal-pay-contract/src/passes.ts',
    'packages/rail-kit/src/passes.ts',
    'apps/customer/src/next/ui/rooms/card/shop-pass.tsx',
    'apps/customer/src/next/live/rooms/card/try.ts',
    'packages/pretend-rails/src/supplier.mjs',
    'crates/svc-bank/src/cards/network/bill/worker.rs',
  ],
  proof: [
    'services/svc-personal-pay/test/passes.test.ts',
    'apps/customer/src/next/live/rooms/passes/passes.test.ts',
    'apps/customer/src/next/ui/rooms/passes/passes.test.tsx',
    'packages/rail-kit/src/passes.test.ts',
    'packages/pretend-rails/src/supplier.test.mjs',
    'packages/pretend-rails/src/issuer.test.mjs',
    'apps/customer/src/next/live/rooms/card/trial.test.ts',
  ],
} satisfies Feature;
