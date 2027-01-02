import type { Feature } from '../../feature';

export default {
  name: 'Urgent notices',
  called: ['closed app warning', 'liquidation warning', 'push warning', 'unprotected trade notice'],
  for: 'Tells somebody whose app is closed that a trade or a loan is near liquidation, a trade has no stop, we can’t see their trades, or an order waits that their own limit should have cancelled.',
  never: [
    'Each danger is told once, and again when a forced close gets much nearer, only to who allowed it.',
    'Switching other messages off never silences these.',
    'The settings say that a trade without a stop can stay silent.',
    'The service’s sum equals the screen’s.',
  ],
  reads: ['position', 'protection', 'price', 'account'],
  changes: ['message'],
  on: {
    desktop: 'apps/customer/src/next/ui/alerts/TellHere.tsx#TellHost',
    phone: 'apps/customer/src/next/ui/alerts/TellHere.tsx#TellHost',
  },
  code: ['services/svc-trade/src/venue/urgent-notice-math.ts', 'apps/customer/src/next/live/lines/urgent-notice.ts'],
  marks: ['urgent-notice'],
  proof: ['apps/customer/src/next/live/lines/urgent-notice.test.ts', 'services/svc-notify/src/venue-urgent-notice-notify.test.ts'],
} satisfies Feature;
