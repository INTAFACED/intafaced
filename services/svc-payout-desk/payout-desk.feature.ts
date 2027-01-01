export default {
  name: 'Payout desk',
  called: ['payroll', 'pay a list', 'bulk payout', 'batch payment', 'pay a team'],
  for: 'Pays a whole list of people in one transaction out of a firm’s own wallet.',
  never: ['Nobody is paid twice, also after a crash.', 'What was approved is exactly the list that is paid.', 'We never hold the money.'],
  note: 'Test network only.',
  reads: ['balance', 'account'],
  changes: ['transfer'],
  on: { desktop: 'services/svc-payout-desk/page', phone: 'services/svc-payout-desk/page' },
  code: ['services/svc-payout-desk/src', 'packages/payout-desk-contract/src', 'apps/customer/src/next/base/next-door.ts'],
  proof: [
    'services/svc-payout-desk/test/e2e/flow.test.ts',
    'services/svc-payout-desk/test/e2e/kill.test.ts',
    'services/svc-payout-desk/src/domain/property.test.ts',
  ],
};
