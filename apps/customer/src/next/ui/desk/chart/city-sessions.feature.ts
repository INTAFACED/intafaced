import type { Feature } from '../../../feature';

export default {
  name: 'Volume by session',
  called: ['session volume profile', 'asia session', 'london session', 'new york session'],
  for: 'Draws how much was traded at each price in Asia, London and New York, with the busiest price and the value area of each.',
  never: [
    'A session keeps its city’s hours through daylight saving, and the chart says which hours are meant.',
    'A session whose beginning the candles don’t reach isn’t drawn.',
    'A replay counts nothing after the moment shown.',
    'An alert or order taken from a line has the price the chart says.',
  ],
  note: 'Hours that begin within a longer candle are read from finer ones.',
  reads: ['price'],
  on: { desktop: 'apps/customer/src/next/ui/desk/chart/Traded.tsx', phone: 'apps/customer/src/next/ui/phone/study.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/chart/city-sessions.ts',
    'apps/customer/src/next/ui/desk/chart/profile.ts',
    'apps/customer/src/next/ui/desk/chart/Traded.tsx',
  ],
  proof: ['apps/customer/src/next/ui/desk/chart/city-sessions.test.ts', 'apps/customer/src/next/ui/desk/chart/traded-levels.test.tsx'],
} satisfies Feature;
