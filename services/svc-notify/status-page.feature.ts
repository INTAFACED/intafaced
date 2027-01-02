export default {
  name: 'Written incidents',
  called: ['incident', 'maintenance', 'status mail'],
  for: 'Keeps what a person wrote about a fault or planned work, and writes to who asked for it.',
  never: ['What nobody measured is not called working.', 'An incident is written by a person, never made up.'],
  note: 'Nobody can reach it: no screen writes an incident, and none shows one. Whether the product works now is measured by svc-edge and stands on the page /status.',
  changes: ['message'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['services/svc-notify/src/status-page', 'packages/contracts/src/notify-status-page-procedures.ts'],
  proof: ['services/svc-notify/src/status-page/webhook-ssrf.test.ts'],
};
