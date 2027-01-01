import type { Feature } from '../../../feature';

export default {
  name: 'An indicator of your own',
  called: ['custom indicator', 'own indicator', 'formula', 'pine'],
  for: 'Draws a formula somebody wrote, such as ema(close, 20) - ema(close, 50), on their chart like any other indicator, kept by name.',
  never: ['Nothing typed, saved or sent ever runs as code.', 'It says the same number as “Test an idea” for the same formula.'],
  note: 'Kept as an indicator set of that one line. A single number per candle, no script. Alerts and scans don’t know it yet.',
  changes: ['setup'],
  reads: ['setup'],
  on: { desktop: 'apps/customer/src/next/ui/desk/chart/OwnLine.tsx', phone: 'apps/customer/src/next/ui/phone/study.tsx#StudyMenu' },
  code: [
    'apps/customer/src/next/ui/desk/chart/OwnLine.tsx#OwnForm',
    'apps/customer/src/next/ui/desk/own-wishes.ts#ownWish',
    'packages/conditions/src/own-line.ts#ownLine',
  ],
  marks: ['ownLine', 'OwnLines'],
  proof: ['apps/customer/src/next/ui/desk/chart/own-line.test.ts', 'services/svc-strategy-lab/test/unit/chart-and-lab.test.ts'],
} satisfies Feature;
