import type { Feature } from '../../feature';

export default {
  name: 'Orders that wait for the market',
  called: [
    'if this then that',
    'conditional order',
    'when btc closes below',
    'order on rsi',
    'when funding goes negative',
    'indicator order',
  ],
  for: 'Keeps an order until a price, an indicator, a drawn line, funding or open interest does what the person wrote, then asks them.',
  never: [
    'It asks: nothing is sent without a yes at that moment.',
    'One try gets it, so no second tab or device sends it too.',
    'It is no protection, and says when nobody watched.',
    'A stop typed as a distance is worked out from the price at that moment.',
  ],
  note: 'It ends after three days at most.',
  reads: ['price', 'position', 'account'],
  changes: ['order', 'message', 'alert'],
  on: { desktop: 'apps/customer/src/next/ui/desk/waits/index.tsx', phone: 'apps/customer/src/next/ui/columns/ready-here.tsx' },
  code: [
    'apps/customer/src/next/live/waits/index.ts',
    'apps/customer/src/next/base/conditions.ts',
    'packages/contracts/src/alert-wait.ts',
    'services/svc-notify/src/alerts/waits.ts',
    'apps/customer/src/next/ui/desk/waits/index.tsx',
    'apps/customer/src/next/ui/desk/waits/cards.tsx',
    'apps/customer/src/next/ui/columns/ready-here.tsx',
  ],
  marks: ['waitPlanSchema', 'waitDraftSchema'],
  proof: [
    'apps/customer/src/next/live/waits/waits.test.ts',
    'apps/customer/src/next/base/conditions.test.ts',
    'services/svc-notify/src/alerts/watches.test.ts',
    'services/svc-notify/src/alerts/waits.test.ts',
    'apps/customer/tests/real-app/next-waiting-venue.pw.mjs',
  ],
} satisfies Feature;
