import type { Feature } from '../../feature';

export default {
  name: 'One line',
  called: ['tips', 'coach', 'one line', 'suggestion on home'],
  for: 'Says one short sentence with one button at the few moments that matter, and is silent otherwise.',
  never: [
    'A near forced close comes first.',
    'It never urges anybody to trade.',
    'Ignored three times, a line goes quiet, except for a forced close.',
    'Putting one trade without a stop loss off never hides the next one.',
    'No order ends “Later”.',
    'Whoever put a trade without a stop loss off hears of it again under 10% and under 5% from liquidation, once each.',
  ],
  reads: ['position', 'protection', 'rule', 'result', 'spendable'],
  changes: ['message'],
  on: { desktop: 'apps/customer/src/next/ui/desk/one-line.tsx', phone: 'apps/customer/src/next/ui/phone/home.tsx#OneLinePhoneNeed' },
  code: [
    'apps/customer/src/next/ui/desk/one-line.tsx',
    'apps/customer/src/next/live/lines/index.ts#pick',
    'apps/customer/src/next/live/lines/live.ts',
    'apps/customer/src/next/live/lines/leave.ts',
    'apps/customer/src/next/live/lines/day.ts',
  ],
  proof: [
    'apps/customer/src/next/live/lines/index.test.ts',
    'apps/customer/src/next/live/lines/live.test.ts',
    'apps/customer/src/next/ui/desk/one-line.test.ts',
    'apps/customer/tests/real-app/next-one-line-venue.pw.mjs',
  ],
} satisfies Feature;
