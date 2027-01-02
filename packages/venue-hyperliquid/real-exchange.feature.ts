export default {
  name: 'The real exchange',
  called: ['real money lock', 'first real trade', 'mainnet'],
  for: 'Orders, deposits and withdrawals at the real Hyperliquid, and the first trade there as one command.',
  never: [
    'Nothing opens a trade with real money without a release both founders signed for exactly this version, and its limits count an order whose answer got lost.',
    'Closing, cancelling and taking money out to the own wallet never ask the lock; money for another address does.',
    'A deposit goes only into the account of the wallet that signs it.',
  ],
  note: 'What is signed decides (real-money.ts).',
  reads: ['position'],
  changes: ['position', 'protection'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: [
    'packages/real-money-lock/src/lock.ts',
    'packages/venue-hyperliquid/src/real-money.ts',
    'packages/venue-hyperliquid/src/circle-deposit.ts',
    'packages/venue-hyperliquid/src/first-trade/steps.ts',
    'apps/customer/src/next/live/moves/sending/circle.ts',
    'apps/customer/src/next/live/money/over-circle.ts',
  ],
  marks: ['REAL_MONEY_FOUNDERS', 'circleDepositCall', 'firstTrade'],
  proof: [
    'packages/venue-hyperliquid/src/real-money.test.ts',
    'packages/venue-hyperliquid/src/circle-deposit.test.ts',
    'packages/venue-hyperliquid/src/first-trade/steps.test.ts',
    'apps/customer/src/next/live/moves/sending/sending.test.ts',
  ],
};
