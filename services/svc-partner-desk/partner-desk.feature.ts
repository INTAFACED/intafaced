export default {
  name: 'Partner desk',
  called: ['affiliate', 'group leader', 'revenue share', 'partners'],
  for: 'Shows a group’s leader what they earn of the app fee on the group’s trades.',
  never: ['We never hold the money or a trader’s key.', 'A trader sees who earns on them.', 'One order counts once.'],
  note: 'Test network only.',
  reads: ['account', 'order', 'result'],
  changes: ['result'],
  on: { desktop: 'services/svc-partner-desk/page', phone: 'services/svc-partner-desk/page' },
  code: [
    'services/svc-partner-desk/src',
    'services/svc-partner-desk/page',
    'packages/partner-desk-contract/src',
    'apps/customer/src/next/base/next-door.ts',
  ],
  proof: ['services/svc-partner-desk/test/e2e/flow.test.ts', 'services/svc-partner-desk/src/domain/judge.test.ts'],
};
