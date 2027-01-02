export default {
  name: 'Adding money from a bank',
  called: ['bank payment', 'bank deposit', 'money from a bank account', 'onramp', 'pay by bank', 'returned deposit'],
  for: 'Tracks a bank payment from the initial quote through partner confirmation, credit and a possible return.',
  never: [
    'Only the owner can read the request.',
    'Credit and return use the original purchase, even after a restart or a change of price source.',
    'Repeating a confirmation or return never moves money twice.',
  ],
  reads: ['account'],
  changes: ['balance'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['crates/svc-bank/src/ramps/onramp/add_money.rs#paid', 'crates/svc-bank/src/ramps/onramp/add_money.rs#returned'],
  proof: [
    'crates/svc-bank/tests/ramps_onramp_db.rs#a_pending_payment_outlives_its_price_source_and_is_credited_and_returned_once_across_restarts',
  ],
};
