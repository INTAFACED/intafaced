import type { Feature } from '../../feature';

export default {
  name: 'Stop to entry with fees',
  called: ['break even', 'breakeven', 'stop to entry'],
  for: 'Moves the stop to where the trade ends without a loss, its fees included.',
  never: ['Fees that aren’t known are said, never counted as zero.', 'The new stop stands before the old one goes.'],
  note: 'It exists on the key E, in Search and on our service, so extend that.',
  reads: ['position', 'price', 'result'],
  changes: ['protection'],
  keys: ['Stop to entry with fees'],
  on: { desktop: 'apps/customer/src/next/ui/desk/DeskKeys.tsx', phone: 'apps/customer/src/next/ui/phone/finds.tsx' },
  code: [
    'services/svc-trade/src/venue/breakeven.ts',
    'apps/customer/src/next/live/orders/so-far.ts',
    'apps/customer/src/next/ui/desk/DeskKeys.tsx',
  ],
  marks: ['breakevenAt', 'Stop to entry with fees'],
  proof: ['services/svc-trade/src/venue/breakeven.test.ts', 'apps/customer/src/next/ui/desk/stop-keys.test.tsx'],
} satisfies Feature;
