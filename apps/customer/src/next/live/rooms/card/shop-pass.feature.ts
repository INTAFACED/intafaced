import type { Feature } from '../../../feature';

export default {
  name: 'Shop pass',
  called: ['gift card', 'shop voucher', 'pass at checkout'],
  for: 'Pays a shop that doesn’t take us: a pass out of the wallet, with a code its till reads.',
  never: [
    'A pass costs what it is worth, and is paid once.',
    'What is still to pay or stays is said before the yes.',
    'No code: the dollars go back, once, and a late one is never shown.',
    'Only its buyer sees a code, never while frozen.',
    'A code stays offline until they sign out.',
  ],
  note: 'Its owner says what is left.',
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
