export default {
  name: 'Many people at one exchange address',
  called: ['too many requests', 'rate limit', 'request weight', 'exchange limit', '429'],
  for: 'Everybody sees what they have and gets out at once while many people share the one internet address we ask the exchange from.',
  never: [
    'A close, a cancel or a stop never waits behind what a page reads.',
    'No figure is shown as newer than it is known to be true, and no list of orders as newer than it was read.',
  ],
  note: 'The exchange counts by address and minute. Free of that: all trades, all marks, and what happens to ten accounts.',
  reads: ['position', 'protection'],
  changes: [],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: [
    'packages/venue-hyperliquid/src/budget.ts',
    'packages/venue-hyperliquid/src/standing.ts',
    'packages/venue-hyperliquid/src/reprice.ts',
    'packages/venue-hyperliquid/src/account-seats.ts',
    'packages/venue-hyperliquid/src/core.ts',
  ],
  marks: ['BOX_WEIGHT_BUDGET', 'StandingAnswers', 'AccountSeats'],
  proof: [
    'packages/venue-hyperliquid/src/budget.test.ts',
    'packages/venue-hyperliquid/src/standing.test.ts',
    'packages/venue-hyperliquid/src/reprice.recorded.test.ts',
    'packages/venue-hyperliquid/src/account-seats.test.ts',
    'packages/venue-hyperliquid/src/shared-reads.test.ts',
  ],
};
