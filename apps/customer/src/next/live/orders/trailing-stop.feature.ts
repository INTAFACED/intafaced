import type { Feature } from '../../feature';

export default {
  name: 'Trailing stop',
  called: ['trailing', 'trail', 'trailing stop loss'],
  for: 'A stop that follows the best price at a fixed distance, so a trade that ran keeps most of what it made.',
  never: [
    'It only ever moves in the trade’s favour, and only closes.',
    'The exchange itself holds and moves it wherever it can (trailsStops), so it goes on while we are down. A screen says who holds it before anybody relies on it.',
    'Where it can’t be had it is refused, and never quietly left out or sent as a plain stop.',
  ],
  note: 'Its trigger moves: read currentTrigger, never triggerPrice. Another distance is a new stop in place of the old one, never a gap.',
  reads: ['position', 'price', 'permission'],
  changes: ['protection'],
  code: [
    'packages/venue-contracts/src/trail.ts#trailOn',
    'services/svc-trade/src/venue/protections.ts#trailing_stop',
    'services/svc-trade/src/venue/protection-store.ts#setBest',
    'packages/contracts/src/trade-venue-door.ts#PROTECTION_KINDS',
  ],
  marks: ['trailing_stop', 'trailingDistance', 'trailingPercent', 'trailsStops'],
  proof: [
    'packages/venue-contracts/src/trail.test.ts',
    'packages/venue-practice/src/trail.test.ts',
    'services/svc-trade/src/venue/protections.test.ts',
    'services/svc-trade/src/venue/server-agent-freeze-revoke.test.ts',
  ],
} satisfies Feature;
