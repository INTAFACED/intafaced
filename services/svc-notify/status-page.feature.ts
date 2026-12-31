export default {
  name: 'Status page',
  called: ['status', 'incident', 'outage', 'is it down', 'maintenance'],
  for: 'Tells anybody which parts of the product work now, and writes to who asked for it.',
  never: ['What nobody measured is not called working.', 'An incident is written by a person, never made up.'],
  changes: ['message'],
  code: ['services/svc-notify/src/status-page', 'packages/contracts/src/notify-status-page-procedures.ts'],
  proof: ['services/svc-notify/src/status-page/webhook-ssrf.test.ts'],
};
