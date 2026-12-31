import type { Feature } from '../../feature';

export default {
  name: 'Urgent notices',
  called: ['closed app warning', 'liquidation warning', 'push warning', 'unprotected trade notice'],
  for: 'Tells somebody whose app is closed that a forced close is near or a trade has no stop.',
  never: [
    'Each danger is told once, even with the page open, and only to who allowed it.',
    'Switching other messages off never silences these.',
    'The service’s sum equals the screen’s.',
  ],
  reads: ['position', 'protection', 'price', 'account'],
  changes: ['message'],
  on: {
    desktop: 'apps/customer/src/next/ui/glass/home.tsx#PushOfferNeed',
    phone: 'apps/customer/src/next/ui/phone/home.tsx#PushOfferPhoneNeed',
  },
  code: ['services/svc-trade/src/venue/urgent-notice-math.ts', 'apps/customer/src/next/live/lines/urgent-notice.ts'],
  marks: ['urgent-notice'],
  proof: ['apps/customer/src/next/live/lines/urgent-notice.test.ts', 'services/svc-notify/src/venue-urgent-notice-notify.test.ts'],
} satisfies Feature;
