import type { Feature } from '../../feature';

export default {
  name: 'Can I walk away?',
  called: ['leave', 'going to sleep', 'overnight', 'is it safe to leave', 'walk away'],
  for: 'Says whether the open trades hold while nobody watches, and what to do first if not.',
  never: [
    'Yes is said only when every stop and every danger was read.',
    'No yes while an order worked in pieces, by the exchange or by us, can still add to a trade.',
  ],
  note: 'A public page (/walk-away, or "can I sleep" in Search) answers it for any address, without sign-in, and adds what one bad night could cost all of its trades together (`base/bare-trades.ts#badNightOf`).',
  reads: ['position', 'protection', 'order', 'price', 'rule', 'idea'],
  on: { desktop: 'apps/customer/src/next/ui/glass/home.tsx#CalmLeaving', phone: 'apps/customer/src/next/ui/phone/home.tsx#CalmLeaving' },
  code: [
    'apps/customer/src/next/live/risk/walk.ts#walkOf',
    'apps/customer/src/next/live/risk/walk-away.ts',
    'apps/customer/src/next/live/risk/steps.ts',
    'apps/customer/src/next/live/risk/dates-ahead.ts',
    'apps/customer/walk-away.html',
    'apps/customer/src/next/night/judge.ts',
    'apps/customer/src/next/ui/night/index.tsx',
  ],
  marks: ['walkOf'],
  proof: [
    'apps/customer/src/next/live/risk/walk.test.ts',
    'apps/customer/src/next/night/nights.test.ts',
    'apps/customer/tests/real-app/next-calm-venue.pw.mjs',
  ],
} satisfies Feature;
