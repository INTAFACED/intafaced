export default {
  name: 'Shop refund',
  called: ['refund on its way', 'given back', 'rupiah refund'],
  for: 'A shop gives rupiah back in parts, and whoever paid gets their own dollars back where they paid from.',
  never: [
    '“Given back” is said only once the guest has the dollars. Until then both sides read that they are on their way.',
    'One refund is paid once: another number is tried only when the one before it can never arrive.',
    'It is tried until the dollars are there, and after an hour our alarm rings.',
    'Never more back than was paid.',
  ],
  reads: ['account'],
  changes: ['balance'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/shop/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/phone.tsx' },
  code: [
    'crates/svc-bank/src/automations/bank/refund.rs',
    'crates/svc-bank/src/automations/bank/orders.rs#left_to_return',
    'crates/svc-bank/src/automations/bank/orders/wallet.rs#dollars_back',
    'services/svc-personal-pay/src/spends.ts#refund',
  ],
  proof: [
    'crates/svc-bank/tests/shop_wallet_db.rs',
    'crates/svc-bank/tests/shop_refunds_db.rs',
    'services/svc-personal-pay/test/spends.test.ts',
  ],
};
