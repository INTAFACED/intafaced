import type { Feature } from '../../../feature';

export default {
  name: 'Drawing on the chart',
  called: [
    'drawing tools',
    'trend line',
    'horizontal ray',
    'fibonacci',
    'fib extension',
    'pitchfork',
    'brush',
    'price range',
    'date range',
    'undo a drawing',
  ],
  for: 'Lets a trader mark a market’s chart with lines, levels and measures, kept for every chart of it and for the phone.',
  never: [
    'A drawing moves no stop, and where both lie the press is the stop’s.',
    'A drawing opens as it was after every update, and yesterday’s app can still read it.',
    'A drawing belongs to one person and one market.',
  ],
  note: 'A newer tool is kept as one of the first eleven shapes, with its own name beside it (`as`). A brush line is a box of two spots and one short string (`run`), because all drawings share one record of limited size.',
  reads: ['selection'],
  changes: ['setup'],
  on: { desktop: 'apps/customer/src/next/ui/desk/chart/Draw.tsx', phone: 'apps/customer/src/next/ui/phone/study.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/chart/Draw.tsx',
    'apps/customer/src/next/ui/desk/chart/drawings.ts',
    'apps/customer/src/next/ui/desk/chart/tools.ts',
    'apps/customer/src/next/ui/desk/chart/stroke.ts',
    'apps/customer/src/next/ui/desk/chart/shapes.ts',
    'apps/customer/src/next/ui/desk/chart/use-drawn.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/desk/chart/tools.test.ts',
    'apps/customer/src/next/ui/desk/chart/between-tabs.test.ts',
    'apps/customer/src/next/ui/desk/chart/stage-lifecycle.test.ts',
    'apps/customer/src/next/ui/phone/study-stage.test.ts',
  ],
} satisfies Feature;
