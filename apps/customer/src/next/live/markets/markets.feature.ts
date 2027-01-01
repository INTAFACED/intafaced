import type { Feature } from '../../feature';

export default {
  name: 'Markets and a coin’s page',
  called: ['markets', 'prices', 'coin page', 'movers', 'what moved'],
  for: 'Lists every market there is, what moved and what is usual, and gives each coin a page.',
  never: ['A closed or unlisted market says so.', 'A price shows its age when it is late.'],
  reads: ['price', 'setup', 'position'],
  changes: ['selection'],
  rooms: ['markets', 'coin'],
  on: { desktop: 'apps/customer/src/next/ui/glass/markets.tsx', phone: 'apps/customer/src/next/ui/phone/room-markets.tsx' },
  code: [
    'apps/customer/src/next/live/markets/index.ts',
    'apps/customer/src/next/ui/glass/markets.tsx',
    'apps/customer/src/next/ui/phone/room-markets.tsx',
    'apps/customer/src/next/ui/columns/coin.tsx',
  ],
  proof: [
    'apps/customer/src/next/live/markets/markets.test.ts',
    'apps/customer/src/next/ui/glass/markets-sort.test.tsx',
    'apps/customer/tests/real-app/next-markets-venue.pw.mjs',
  ],
} satisfies Feature;
