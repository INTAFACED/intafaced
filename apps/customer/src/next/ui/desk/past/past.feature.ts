import type { Feature } from '../../../feature';

export default {
  name: 'Replay from a candle',
  called: ['bar replay', 'replay from here', 'practise on the past', 'practice on the past', 'backtest by hand', 'paper trade the past'],
  for: 'Puts the desk or the phone’s chart back to a picked candle, to step or play on and practise trades.',
  never: [
    'Nothing later than the moment shows: no price, indicator, drawing or total.',
    'No practice order reaches the exchange or the account.',
    'One candle that met stop and target counts as the stop.',
    'What nobody kept is said, not made up.',
  ],
  note: 'All its candles come through `tape.ts`, so whatever reads `plug.candles` is right by itself.',
  reads: ['price'],
  on: { desktop: 'apps/customer/src/next/ui/desk/past/Past.tsx', phone: 'apps/customer/src/next/ui/phone/past/room.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/past/tape.ts',
    'apps/customer/src/next/ui/desk/past/account.ts',
    'apps/customer/src/next/ui/desk/past/past-plug.ts',
    'apps/customer/src/next/ui/desk/past/Past.tsx',
    'apps/customer/src/next/live/past.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/past/past.test.ts',
    'apps/customer/src/next/ui/desk/past/bar.test.tsx',
    'apps/customer/src/next/ui/desk/past/lined-up.test.tsx',
    'apps/customer/src/next/ui/phone/past/room.test.tsx',
  ],
} satisfies Feature;
