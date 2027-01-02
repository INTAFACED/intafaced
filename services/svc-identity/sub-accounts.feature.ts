export default {
  name: 'Sub-accounts',
  called: ['sub account', 'subaccount', 'second account', 'separate account'],
  for: 'Gives one person several accounts of their own, each with its own features and money.',
  never: ['One is only deleted when nothing is left in it.', 'A key for one never reaches another.'],
  reads: ['account', 'balance'],
  changes: ['account', 'permission'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['services/svc-identity/src/sub-accounts', 'packages/contracts/src/identity-sub-accounts-procedures.ts'],
  marks: ['IDENTITY_SUB_ACCOUNTS_CREATE'],
  proof: [
    'services/svc-identity/src/sub-accounts/sub-account-delete.pg.test.ts',
    'services/svc-edge/src/sub-account-key-route.property.test.ts',
  ],
};
