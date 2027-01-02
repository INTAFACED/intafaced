import type { Feature } from '../../../feature';

export default {
  name: 'VWAP from a candle',
  called: ['anchored vwap', 'avwap', 'vwap from a candle', 'vwap bands'],
  for: 'Draws the average price paid, by volume, since a candle somebody picked, on every chart of that market.',
  never: [
    'Nothing before its start counts, and in a replay nothing after the moment shown.',
    'Without candles back to its start there is no line, and the chart says so.',
    'An alert on it follows the number of the chart of the same candles.',
  ],
  reads: ['price'],
  on: { desktop: 'apps/customer/src/next/ui/desk/chart/Chart.tsx', phone: 'apps/customer/src/next/ui/phone/study.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/chart/anchors.ts',
    'packages/conditions/src/anchored.ts',
    'packages/conditions/src/judge.ts#followedUntil',
  ],
  proof: ['apps/customer/src/next/ui/desk/chart/anchors.test.ts', 'packages/conditions/src/anchored.test.ts'],
} satisfies Feature;
