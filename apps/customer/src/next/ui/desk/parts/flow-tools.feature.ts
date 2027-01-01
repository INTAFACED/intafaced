import type { Feature } from '../../../feature';

export default {
  name: 'Depth, flow and large trades',
  called: [
    'cvd',
    'delta',
    'footprint',
    'heatmap',
    'liquidity',
    'volume by price',
    'depth',
    'trade flow',
    'large trades',
    'volume by price',
    'volume profile',
    'order flow',
    'big trades',
  ],
  for: 'Reads the book and the tape: where size waits, who presses, the largest trades and at which price volume traded.',
  never: ['A trade of unknown side counts for neither side.', 'A gap in the tape starts a new sample instead of being filled.'],
  note: 'Large trades stand under the Scanner and Volume by price on Pro: the owner’s pick. No heat map.',
  reads: ['price', 'selection'],
  panels: ['depth', 'flow', 'blocks', 'profile'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/FlowTools.tsx', phone: 'not on the phone' },
  code: ['apps/customer/src/next/ui/desk/parts/FlowTools.tsx', 'apps/customer/src/next/ui/desk/parts/flow-tools.ts'],
  marks: ['flowOf', 'largestOf', 'volumeAtPrice'],
  proof: ['apps/customer/src/next/ui/desk/parts/flow-tools.test.tsx', 'apps/customer/tests/real-app/next-depth-venue.pw.mjs'],
} satisfies Feature;
