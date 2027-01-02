import type { Feature } from '../../../feature';

export default {
  name: 'Replay from a candle',
  called: ['bar replay', 'replay from here', 'practise on the past', 'practice on the past', 'backtest by hand', 'paper trade the past'],
  for: 'Puts the whole desk back to a candle the person picked, to step or play on from there and practise trades on what really happened.',
  never: [
    'Nothing that came after the moment is shown: no price, no indicator, no drawing, no total.',
    'A practice order never reaches the exchange or the account.',
    'When one candle met both the stop and the target, the stop counts.',
    'What the exchange didn’t keep is said, not made up.',
  ],
  note: 'Every candle of the past desk comes through one place, `tape.ts`. Whoever works something out from `plug.candles` is right there without doing anything.',
  reads: ['price'],
  on: { desktop: 'apps/customer/src/next/ui/desk/past/Past.tsx', phone: 'not on the phone' },
  code: [
    'apps/customer/src/next/ui/desk/past/tape.ts',
    'apps/customer/src/next/ui/desk/past/account.ts',
    'apps/customer/src/next/ui/desk/past/past-plug.ts',
    'apps/customer/src/next/ui/desk/past/Past.tsx',
    'apps/customer/src/next/live/past.ts',
  ],
  proof: ['apps/customer/src/next/ui/desk/past/past.test.ts', 'apps/customer/src/next/ui/desk/past/lined-up.test.tsx'],
} satisfies Feature;
