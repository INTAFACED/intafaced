export default {
  name: 'Bank money',
  called: ['spaces', 'pots', 'shared pot', 'bank transfer', 'schedules', 'iban', 'auto invest'],
  for: 'Everyday money at a partner bank: spaces, shared pots, transfers, schedules and money from a bank.',
  never: [
    'We hold none of it: a balance is the sum of its moves at the partner.',
    'A schedule pays once for each date.',
    'Our part of a shop payment goes back with a refund.',
    'A refund of a shop is paid once, and “given back” means that the guest has the dollars.',
    'Only its owner hears that a bill didn’t go out, once, and never while it may have left.',
  ],
  note: 'On the beta every bank and card partner is a TEST stand-in.',
  reads: ['account'],
  changes: ['balance', 'transfer'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/phone.tsx' },
  code: ['crates/svc-bank/src', 'apps/customer/src/next/live/rooms/pay/bank.ts', 'apps/customer/src/next/plug/rooms/bank.ts'],
  proof: [
    'crates/svc-bank/tests/spaces_db.rs',
    'crates/svc-bank/tests/our_part_db.rs',
    'crates/svc-bank/tests/shop_wallet_db.rs',
    'crates/svc-bank/tests/transfers_send_db.rs',
    'crates/svc-bank/tests/transfers_schedules_db.rs',
  ],
};
