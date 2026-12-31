import type { Feature } from '../../feature';

export default {
  name: 'Orders that wait for the market',
  called: ['if this then that', 'conditional order', 'when btc closes below'],
  for: 'Keeps an order until the price or a candle’s close does what the person wrote, then asks them.',
  never: [
    'It asks: nothing is sent without a yes at that moment.',
    'One try gets it, so no second tab or device sends it too.',
    'It is no protection, and says when nobody watched.',
  ],
  note: 'It ends after three days at most.',
  reads: ['price', 'position', 'account'],
  changes: ['order', 'message', 'alert'],
  code: [
    'apps/customer/src/next/live/waits/index.ts',
    'packages/contracts/src/alert-wait.ts',
    'services/svc-notify/src/alerts/waits.ts',
    'apps/customer/src/next/ui/desk/waits/index.tsx',
    'apps/customer/src/next/ui/desk/waits/cards.tsx',
  ],
  marks: ['waitPlanSchema', 'waitDraftSchema'],
  proof: [
    'apps/customer/src/next/live/waits/waits.test.ts',
    'services/svc-notify/src/alerts/waits.test.ts',
    'apps/customer/tests/real-app/next-waiting-venue.pw.mjs',
  ],
} satisfies Feature;
