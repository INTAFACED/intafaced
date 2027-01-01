import type { Feature } from '../../feature';

export default {
  name: 'One trade’s story',
  called: ['trade page', 'trade details', 'trade notes', 'note on a trade', 'deal'],
  for: 'Tells one trade from its first order to flat: fills, stops, costs, result and the person’s own note.',
  never: ['It has one address on every device.', 'Its fees and funding count once.'],
  reads: ['order', 'result', 'position', 'protection'],
  changes: ['result'],
  on: { desktop: 'apps/customer/src/next/ui/glass/stage-deal.tsx', phone: 'apps/customer/src/next/ui/phone/deal.tsx' },
  code: [
    'apps/customer/src/next/live/deal/index.ts#createDeal',
    'apps/customer/src/next/ui/columns/deal.tsx',
    'apps/customer/src/next/ui/phone/deal.tsx',
    'apps/customer/src/next/ui/glass/stage-deal.tsx',
  ],
  marks: ['createDeal'],
  proof: ['apps/customer/src/next/live/deal/index.test.ts', 'apps/customer/src/next/live/deal/tell.test.ts'],
} satisfies Feature;
