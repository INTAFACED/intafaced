import type { Feature } from '../../feature';

export default {
  name: 'Stop entry',
  called: [
    'breakout order',
    'breakout entry',
    'buy stop',
    'sell stop',
    'buy above',
    'sell below',
    'stop limit entry',
    'buy if it breaks out',
    'enter on a breakout',
  ],
  for: 'Leaves an entry at the exchange that buys above or sells below the price of now, by itself, also while the app is closed.',
  never: [
    'The yes is given when it is placed: it never asks again.',
    'With a stop it goes out only where our service can set that stop as it fills.',
    'It is refused once the price has passed.',
  ],
  note: 'Until it fills, its stop stands at our service. The exchange judges its money when it fires.',
  reads: ['price', 'position', 'permission', 'rule'],
  changes: ['order', 'protection'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Ticket.tsx', phone: 'apps/customer/src/next/ui/phone/forms.tsx#TradeForm' },
  code: [
    'apps/customer/src/next/live/orders/rules.ts',
    'apps/customer/src/next/live/orders/change.ts',
    'apps/customer/src/next/base/command/stop-entry.ts',
    'packages/venue-contracts/src/trigger-entry.ts',
  ],
  proof: [
    'apps/customer/src/next/live/orders/breakout.test.ts',
    'apps/customer/src/next/base/command/stop-entry.test.ts',
    'apps/customer/src/next/ui/desk/parts/ticket.test.tsx',
  ],
} satisfies Feature;
