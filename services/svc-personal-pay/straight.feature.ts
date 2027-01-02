export default {
  name: 'Straight to the partner',
  called: ['dollars straight to the partner', 'address for one payment', 'one-time address', 'dollars on their way back'],
  for: 'Dollars go from somebody’s own wallet to a partner that pays the shop, with no contract of ours.',
  never: [
    'The wallet signs one transfer of the exact amount, to an address that the partner signed for that payment alone.',
    'Only the partner’s word is “Paid”. Only the network says dollars are back.',
    'A refund comes from the partner, once. Where it gives none, the till says so beforehand.',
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
