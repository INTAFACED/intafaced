export default {
  name: 'Bank money',
  called: ['spaces', 'pots', 'shared pot', 'bank transfer', 'schedules', 'iban', 'auto invest'],
  for: 'Holds everyday money: spaces, shared pots, transfers, schedules and money added from a bank.',
  never: [
    'Every movement is one booking in the ledger, never a balance of its own.',
    'A schedule pays once for each date.',
    'Our part of a shop payment goes back with a refund.',
    'No shop payment starts without a fresh market rate that the whole price agrees with.',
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
    'crates/svc-bank/tests/shop_rate_db.rs',
    'crates/svc-bank/tests/transfers_send_db.rs',
    'crates/svc-bank/tests/transfers_schedules_db.rs',
  ],
};
