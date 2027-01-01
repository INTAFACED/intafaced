import type { Feature } from '../../feature';

export default {
  name: 'Own rules',
  called: [
    'risk limit',
    'loss limit',
    'cool down',
    'overtrading',
    'loss streak',
    'day limit',
    'daily loss limit',
    'pause',
    'max trades',
    'done for today',
    'limits',
  ],
  for: 'Holds the limits somebody set for themselves: a day’s loss, a pause, a number of trades.',
  never: [
    'Our service refuses what breaks one, so no tab or waiting order gets past it.',
    'It never keeps anybody from closing or protecting.',
    'A looser hard limit starts tomorrow.',
    'It promises to cancel waiting orders with the desk closed only where the exchange said that INTAFACED may.',
  ],
  reads: ['result', 'order', 'position'],
  changes: ['rule', 'order'],
  does: ['rest:rule', 'rest:done'],
  on: { desktop: 'apps/customer/src/next/ui/desk/LeftToday.tsx', phone: 'apps/customer/src/next/ui/phone/home.tsx#day-limit' },
  code: [
    'apps/customer/src/next/live/rest/rules.ts#createRules',
    'apps/customer/src/next/ui/desk/LeftToday.tsx',
    'apps/customer/src/next/base/day-limit.ts',
    'packages/contracts/src/trade-limit-procedures.ts',
  ],
  marks: ['createRules', 'TRADE_LIMIT_GET'],
  proof: [
    'apps/customer/src/next/live/rest/rules.test.ts',
    'apps/customer/tests/real-app/next-daily-venue.pw.mjs',
    'apps/customer/tests/real-app/next-caps-venue.pw.mjs',
  ],
} satisfies Feature;
