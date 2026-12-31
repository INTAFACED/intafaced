import type { Feature } from '../../feature';

export default {
  name: 'Urgent notices',
  called: ['closed app warning', 'liquidation warning', 'push warning', 'unprotected trade notice'],
  for: 'Tells somebody whose app is closed that a forced close is near or a trade has no stop.',
  never: ['Only these two dangers, once for each, and only to who allowed it.', 'The service’s sum equals the screen’s.'],
  reads: ['position', 'protection', 'price', 'account'],
  changes: ['message'],
  code: ['services/svc-trade/src/venue/urgent-notice-math.ts', 'apps/customer/src/next/live/lines/urgent-notice.ts'],
  marks: ['urgent-notice'],
  proof: ['apps/customer/src/next/live/lines/urgent-notice.test.ts', 'services/svc-notify/src/venue-urgent-notice-notify.test.ts'],
} satisfies Feature;
