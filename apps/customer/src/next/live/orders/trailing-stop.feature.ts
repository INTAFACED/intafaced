import type { Feature } from '../../feature';

export default {
  name: 'Trailing stop',
  called: ['trailing', 'trail', 'trailing stop loss'],
  for: 'A stop that follows the best price at a fixed distance, so a trade that ran keeps most of what it made.',
  never: [
    'It only ever moves in the trade’s favour, and only closes.',
    'It runs on our engine, not at the exchange, and says so before anybody relies on it.',
    'Without the trading permission it is refused, never quietly left out.',
  ],
  note: 'Its trigger moves: read currentTrigger, never triggerPrice. It can’t replace a resting stop yet.',
  reads: ['position', 'price', 'permission'],
  changes: ['protection'],
  code: [
    'services/svc-trade/src/venue/protections.ts#trailing_stop',
    'services/svc-trade/src/venue/protection-store.ts#setBest',
    'packages/contracts/src/trade-venue-door.ts#PROTECTION_KINDS',
  ],
  marks: ['trailing_stop', 'trailingDistance'],
  proof: ['services/svc-trade/src/venue/protections.test.ts', 'services/svc-trade/src/venue/server-agent-freeze-revoke.test.ts'],
} satisfies Feature;
