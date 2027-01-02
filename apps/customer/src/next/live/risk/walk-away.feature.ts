import type { Feature } from '../../feature';

export default {
  name: 'Can I walk away?',
  called: ['leave', 'leaving', 'before you leave', 'going to sleep', 'overnight', 'is it safe to leave', 'walk away'],
  for: 'Says whether the open trades hold while nobody watches. One press cancels what could open a trade and sets the missing stops, after one review.',
  never: [
    'Yes is said only when every stop and every danger was read.',
    'No yes while an order worked in pieces, by the exchange or by us, can still add to a trade.',
    'The press closes nothing, and after it the yes comes only from what was read from the exchange since.',
  ],
  note: 'A public page (/walk-away, or "can I sleep" in Search) answers it for any address and adds what one bad night could cost.',
  does: ['plug:leave'],
  changes: ['order', 'protection'],
  reads: ['position', 'protection', 'order', 'price', 'rule', 'idea'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Leave.tsx#WalkAway', phone: 'apps/customer/src/next/ui/phone/sure.tsx#PhoneLeave' },
  code: [
    'apps/customer/src/next/live/risk/walk.ts#walkOf',
    'apps/customer/src/next/live/risk/walk-away.ts',
    'apps/customer/src/next/live/risk/steps.ts',
    'apps/customer/src/next/live/risk/ready.ts',
    'apps/customer/src/next/live/orders/leave.ts',
    'apps/customer/src/next/live/orders/read-back.ts',
    'apps/customer/src/next/base/walked.ts',
    'apps/customer/src/next/ui/columns/walk.tsx',
    'apps/customer/walk-away.html',
    'apps/customer/src/next/night/judge.ts',
    'apps/customer/src/next/ui/night/index.tsx',
  ],
  marks: ['walkOf', 'readyOf', 'planLeave'],
  proof: [
    'apps/customer/src/next/live/risk/walk.test.ts',
    'apps/customer/src/next/live/risk/ready.test.ts',
    'apps/customer/src/next/live/orders/leave.test.ts',
    'apps/customer/src/next/base/walked.test.ts',
    'apps/customer/src/next/night/nights.test.ts',
    'apps/customer/tests/real-app/next-calm-venue.pw.mjs',
  ],
} satisfies Feature;
