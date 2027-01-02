export default {
  name: 'Straight to the partner',
  called: ['dollars straight to the partner', 'address for one payment', 'one-time address', 'dollars on their way back'],
  for: 'Somebody’s dollars go from their own wallet to a partner that pays the shop, with no contract of ours in between.',
  never: [
    'The wallet signs one transfer of the exact amount, to an address that the partner signed for that payment alone.',
    'Dollars that got there are no “Paid”. Only the partner’s word is.',
    'They are back only once the network shows exactly that much in the same wallet.',
  ],
  note: 'No stack has such a partner yet. A walk can (`kit.straight()`).',
  reads: ['spendable'],
  changes: ['spendable'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/shop-pay.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/shop-pay.tsx' },
  code: [
    'packages/personal-pay-vault/src/straight.ts',
    'services/svc-personal-pay/src/spends.ts',
    'services/svc-personal-pay/src/watch.ts',
    'crates/svc-bank/src/automations/bank/orders/straight.rs',
    'apps/customer/src/next/live/pay/may-sign.ts',
    'apps/customer/src/next/ui/rooms/pay/shop-pay.tsx#straightSays',
  ],
  proof: [
    'services/svc-personal-pay/test/straight.test.ts',
    'packages/personal-pay-vault/src/straight.test.ts',
    'crates/svc-bank/tests/straight_db.rs',
    'apps/customer/src/next/live/pay/straight.test.ts',
    'apps/customer/src/next/ui/rooms/pay/shop-pay.test.tsx',
  ],
};
