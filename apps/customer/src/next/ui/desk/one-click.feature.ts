import type { Feature } from '../../feature';

export default {
  name: 'One-click trading',
  called: ['one click', '1-click', 'one-click orders', 'instant orders', 'one press', 'hold to send'],
  for: 'Sends a small order on a perpetual at one press, for whoever switched it on.',
  never: [
    'Off until switched on, and seen while on. Market orders need their own yes.',
    'Never above the largest order they chose, $10,000 at most. Engine and service each check.',
    'Size, side, stop and a market order’s worst price stand beside the key.',
    'One press is one order, a double press too.',
    'On the phone only a hold sends limit orders.',
    'No key sends while somebody types.',
  ],
  note: 'Everything else opens its review.',
  reads: ['ticket', 'price', 'position', 'permission', 'rule', 'setup'],
  changes: ['order', 'protection', 'setup'],
  on: { desktop: 'apps/customer/src/next/ui/desk/one-click.tsx', phone: 'apps/customer/src/next/ui/phone/pro-hold.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/one-click.tsx',
    'apps/customer/src/next/ui/desk/one-click-go.tsx',
    'apps/customer/src/next/ui/desk/one-click-send.ts',
    'apps/customer/src/next/ui/phone/pro-hold.tsx',
    'apps/customer/src/next/ui/desk/one-click-on.ts',
    'apps/customer/src/next/base/at-once-asks.ts#reviewedFirst',
    'apps/customer/src/next/live/orders/at-once.ts#needsReview',
    'services/svc-trade/src/venue/user-venue-door.ts#assertInstantOrder',
  ],
  marks: ['REVIEWED_INSTEAD', 'instantMaxQuote', 'useOnePress', 'useOneClick'],
  proof: [
    'apps/customer/src/next/ui/desk/one-click.test.tsx',
    'apps/customer/src/next/ui/phone/pro.test.tsx',
    'apps/customer/src/next/base/at-once.test.ts',
    'apps/customer/src/next/live/orders/at-once.test.ts',
    'services/svc-trade/src/venue/user-venue-protection.test.ts',
  ],
} satisfies Feature;
