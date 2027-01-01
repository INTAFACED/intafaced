export default {
  name: 'The ledger',
  called: ['double entry', 'postings', 'book of money', 'reconciliation', 'balances'],
  for: 'Books every movement of value on our side as a double entry, once.',
  never: [
    'No service keeps a balance of its own.',
    'A posting always sums to zero, and the same key never books twice.',
    'Who may post what is written in the gate.',
  ],
  note: 'What lies at the exchange or on a chain isn’t in it.',
  changes: ['balance', 'transfer'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['crates/svc-ledger/src', 'packages/ledger-client/src/gate'],
  proof: ['crates/svc-ledger/tests/invariants.rs', 'crates/svc-ledger/tests/posting_pg.rs', 'crates/svc-ledger/tests/reconcile_pg.rs'],
};
