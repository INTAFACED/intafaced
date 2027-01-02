export default {
  name: 'Invitation page',
  called: ['landing page', 'waitlist', 'apply', 'enquiry', 'public site'],
  for: 'Tells the public what INTAFACED is and takes their enquiry.',
  never: ['It carries no customer session and none of the app’s code.'],
  changes: ['message'],
  on: { desktop: 'apps/invitation/src', phone: 'apps/invitation/src' },
  code: ['apps/invitation/src', 'services/svc-ops/src/outreach'],
  proof: ['services/svc-ops/src/callers.test.ts'],
};
