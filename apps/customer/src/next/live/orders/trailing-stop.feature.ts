import type { Feature } from '../../feature';

export default {
  name: 'Trailing stop',
  called: ['trailing', 'trail', 'trailing stop loss'],
  for: 'A stop that follows the best price at a fixed distance, so a trade that ran keeps most of what it made.',
  never: [
    'It only ever moves in the trade’s favour, and only closes.',
    'The exchange holds and moves it where it can (trailsStops). Screens say who holds it.',
    'Where it can’t be had it is refused, never sent as a plain stop.',
    'While nobody has changed it, every screen that could change it shows the stop that stands and its loss, never one begun again at the price of now.',
  ],
  note: 'Its trigger moves: read currentTrigger. Another distance is a new stop in place of the old one.',
  reads: ['position', 'price', 'permission'],
  changes: ['protection'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/TrailField.tsx', phone: 'apps/customer/src/next/ui/phone/forms.tsx#ExitForm' },
  code: [
    'apps/customer/src/next/base/trail.ts#trailStart',
    'apps/customer/src/next/live/orders/trail.ts#beginTrail',
    'apps/customer/src/next/live/orders/rules.ts#judgeProtect',
    'apps/customer/src/next/ui/desk/parts/TrailField.tsx#TrailField',
    'apps/customer/src/next/base/use-trail.ts#useTrail',
    'packages/venue-contracts/src/trail.ts#trailOn',
    'services/svc-trade/src/venue/protections.ts#trailing_stop',
    'services/svc-trade/src/venue/protection-store.ts#setBest',
    'packages/contracts/src/trade-venue-door.ts#PROTECTION_KINDS',
  ],
  marks: ['trailing_stop', 'trailingDistance', 'trailingPercent', 'trailsStops'],
  proof: [
    'apps/customer/src/next/live/orders/trailing-stop.test.ts',
    'apps/customer/src/next/ui/columns/following-stop.test.tsx',
    'packages/venue-contracts/src/trail.test.ts',
    'packages/venue-practice/src/trail.test.ts',
    'services/svc-trade/src/venue/protections.test.ts',
    'services/svc-trade/src/venue/server-agent-freeze-revoke.test.ts',
  ],
} satisfies Feature;
