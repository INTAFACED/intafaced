import type { Feature } from '../../feature';

export default {
  name: 'Buy and sell a coin',
  called: ['spot trading', 'buy a coin', 'sell a coin', 'spot', 'convert', 'swap', 'own a coin'],
  for: 'Buys or sells a coin to own, at the price of now or at a price of their own.',
  never: [
    'Exactly the price that was read can be accepted, once.',
    'Without an answer nothing else goes out in that coin.',
    'There is no leverage and no forced close here.',
  ],
  reads: ['price', 'balance', 'permission'],
  changes: ['balance', 'order', 'result'],
  on: { desktop: 'apps/customer/src/next/ui/glass/stage-forms.tsx#SwapForm', phone: 'apps/customer/src/next/ui/phone/forms.tsx#SwapForm' },
  code: [
    'apps/customer/src/next/live/moves/coins.ts',
    'apps/customer/src/next/live/orders/coin.ts',
    'apps/customer/src/next/ui/phone/forms.tsx#SwapForm',
    'apps/customer/src/next/ui/columns/sell.tsx',
  ],
  marks: ['judgeCoin'],
  proof: [
    'apps/customer/src/next/live/moves/coins.test.ts',
    'apps/customer/src/next/live/orders/coin.test.ts',
    'apps/customer/tests/real-app/next-spot-venue.pw.mjs',
  ],
} satisfies Feature;
