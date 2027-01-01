import type { Feature } from '../../../feature';

export default {
  name: 'Chart',
  called: ['candles', 'indicators', 'studies', 'drawings', 'chart trading', 'intervals'],
  for: 'Shows a market’s candles with studies, drawings and the person’s own orders and trades on it.',
  never: [
    'Dragging an own line asks for a change, it never sends one.',
    'A hole in the data is drawn as a hole.',
    'An indicator without enough candles shows nothing.',
    'A finger that drags, pinches or throws never points at a price.',
  ],
  note: 'When a minute turns, a longer interval may show the next trade while the closed minute keeps its close.',
  reads: ['price', 'position', 'order', 'protection', 'selection'],
  changes: ['ticket', 'setup'],
  panels: ['chart'],
  on: { desktop: 'apps/customer/src/next/ui/desk/chart/Chart.tsx', phone: 'apps/customer/src/next/ui/phone/study.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/chart/Chart.tsx',
    'packages/conditions/src/studies.ts#STUDIES',
    'apps/customer/src/next/ui/desk/chart/drawings.ts',
    'apps/customer/src/next/ui/desk/chart/marks.ts',
    'apps/customer/src/next/ui/phone/candles.tsx',
    'apps/customer/src/next/ui/phone/study.tsx',
    'apps/customer/src/next/ui/phone/study-stage.ts',
    'apps/customer/src/next/ui/phone/study-thumb.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/chart/point.test.ts',
    'apps/customer/src/next/ui/desk/chart/between-tabs.test.ts',
    'apps/customer/src/next/ui/desk/chart/stage-lifecycle.test.ts',
    'apps/customer/src/next/ui/phone/study-stage.test.ts',
    'apps/customer/src/next/ui/phone/study-thumb.test.ts',
    'apps/customer/tests/real-app/next-chart-bid-venue.pw.mjs',
  ],
} satisfies Feature;
