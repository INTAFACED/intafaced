import type { Feature } from '../../feature';

export default {
  name: 'One-click trading',
  called: ['one click', '1-click', 'one-click orders', 'instant orders', 'one press'],
  for: 'Sends a small order at one press from the ticket, the order book or the chart, for whoever switched it on. Market orders need a yes of their own.',
  never: [
    'Off until the person switches it on, and seen while it is on.',
    // project-state decision PR #6129: market orders too, for whoever said yes to them, up to their own size.
    'Perpetuals only, up to the largest order the person chose, and never above $10,000. The engine and our service each check, a market order at its worst price.',
    'A yes to limit orders is never a yes to market orders.',
    'Size, side and stop stand beside the key before the press, and the worst price of a market order, which it never goes past.',
    'One press is one order, and a double press too.',
    'No key sends while somebody types.',
  ],
  note: 'Everything else opens its review. A market order goes only from the ticket’s own key; a price in the book or the chart makes a limit order.',
  reads: ['ticket', 'price', 'position', 'permission', 'rule', 'setup'],
  changes: ['order', 'protection', 'setup'],
  on: { desktop: 'apps/customer/src/next/ui/desk/one-click.tsx', phone: 'not on the phone' },
  code: [
    'apps/customer/src/next/ui/desk/one-click.tsx',
    'apps/customer/src/next/ui/desk/one-click-go.tsx',
    'apps/customer/src/next/ui/desk/one-click-on.ts',
    'apps/customer/src/next/base/at-once-asks.ts#reviewedFirst',
    'apps/customer/src/next/live/orders/at-once.ts#needsReview',
    'services/svc-trade/src/venue/user-venue-door.ts#assertInstantOrder',
  ],
  marks: ['REVIEWED_INSTEAD', 'instantMaxQuote', 'useOnePress', 'useOneClick'],
  proof: [
    'apps/customer/src/next/ui/desk/one-click.test.tsx',
    'apps/customer/src/next/base/at-once.test.ts',
    'apps/customer/src/next/live/orders/at-once.test.ts',
    'services/svc-trade/src/venue/user-venue-protection.test.ts',
  ],
} satisfies Feature;
