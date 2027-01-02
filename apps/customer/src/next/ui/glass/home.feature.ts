import type { Feature } from '../../feature';

export default {
  name: 'Home',
  called: ['overview', 'dashboard', 'start page', 'everything you have'],
  for: 'Shows everything somebody has and what needs them now, before anything else.',
  never: [
    'One dollar counts once.',
    'A place that couldn’t be read makes the total unknown, never smaller.',
    'Borrowed dollars stand as a debt of their own, never silently off the dollars.',
  ],
  reads: ['balance', 'spendable', 'position', 'protection', 'result', 'price', 'idea', 'alert', 'message'],
  rooms: ['home'],
  on: { desktop: 'apps/customer/src/next/ui/glass/home.tsx', phone: 'apps/customer/src/next/ui/phone/home.tsx' },
  code: [
    'apps/customer/src/next/ui/glass/home.tsx',
    'apps/customer/src/next/ui/phone/home.tsx',
    'apps/customer/src/next/live/money/have.ts#haveOf',
    'apps/customer/src/next/ui/columns/pages.tsx',
    'apps/customer/src/next/ui/columns/home-dollars.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/columns/home-dollars.test.tsx',
    'apps/customer/src/next/ui/phone/home.test.tsx',
    'apps/customer/src/next/live/money/have.test.ts',
    'apps/customer/src/next/live/money/borrowed.test.ts',
    'apps/customer/src/next/ui/glass/tiles.test.ts',
    'apps/customer/src/next/ui/glass/hero-part.test.tsx',
    'apps/customer/tests/real-app/next-front-venue.pw.mjs',
  ],
} satisfies Feature;
