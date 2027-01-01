import type { Feature } from '../feature';

export default {
  name: 'Trading permission',
  called: ['allow trading', 'agent', 'session key', 'approve', 'builder fee', 'enable trading'],
  for: 'Lets this device send orders for the wallet, and agrees to our fee, once and on purpose.',
  never: [
    'It can never take money out.',
    'Every device has its own, and any of them can be ended.',
    'The fee is never more than what was agreed.',
  ],
  reads: ['account'],
  changes: ['permission'],
  does: ['person:stop trading for me'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Review.tsx', phone: 'apps/customer/src/next/ui/columns/asks-trading.tsx' },
  code: [
    'apps/customer/src/next/live/access.ts',
    'apps/customer/src/next/live/you/traders.ts',
    'services/svc-trade/src/venue/request-signer.ts',
    'services/svc-trade/src/venue/session-key.ts',
  ],
  marks: ['createAccess'],
  proof: [
    'apps/customer/src/next/live/access.test.ts',
    'apps/customer/src/next/live/orders/allow.test.ts',
    'services/svc-trade/src/venue/session-key.test.ts',
    'services/svc-trade/src/builder-fee/builder-fee.money.test.ts',
  ],
} satisfies Feature;
