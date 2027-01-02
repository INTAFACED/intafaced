export default {
  name: 'Operator console',
  called: ['admin', 'back office', 'kill switch', 'staff', 'operators', 'feature flags'],
  for: 'Lets the founders look after accounts and switch parts of the product off.',
  never: [
    'Nothing on it is cached: an old kill switch is a wrong one.',
    'What needs two people needs two.',
    'A founder presses the module switches with their own sign-in; no key for them lies on the server.',
    'It has no money logic of its own.',
    'A shop alarm is settled with a name and a reason, and stays in the comparison of the books.',
  ],
  reads: ['account', 'balance'],
  changes: ['account', 'permission'],
  on: { desktop: 'apps/admin/src', phone: 'not on the phone' },
  code: ['apps/admin/src', 'services/svc-ops/src', 'services/svc-edge/src/kill-switch.ts'],
  proof: [
    'services/svc-edge/src/kill-switch.test.ts',
    'services/svc-ops/src/second-founder.test.ts',
    'apps/customer/tests/real-app/J-ops-console-07.pw.mjs',
    'apps/customer/tests/real-app/founders-switch-a-module.pw.mjs',
  ],
};
