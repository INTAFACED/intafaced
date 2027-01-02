import type { Feature } from '../../feature';

export default {
  name: 'Held back by your limit',
  called: ['what did my limit save me', 'held back', 'limit saved me', 'order my limit stopped', 'blocked by my limit'],
  for: 'Says on Home how far the price has gone against an order that only the person’s own daily limit or “done” stopped.',
  never: [
    'It never says what a trade would have brought.',
    'It is silent when the price went the order’s way.',
    'Only a complete order that this rule alone stopped counts, once, and no two are added up.',
  ],
  note: 'This browser alone keeps the newest, for twelve hours. Coins and ladders aren’t told.',
  reads: ['rule', 'order', 'price'],
  changes: ['message'],
  on: { desktop: 'apps/customer/src/next/ui/glass/home.tsx', phone: 'apps/customer/src/next/ui/phone/home.tsx#OneLinePhoneNeed' },
  code: [
    'apps/customer/src/next/live/lines/held-back.ts#createHeldBack',
    'apps/customer/src/next/base/warm-review.ts#openReview',
    'apps/customer/src/next/ui/desk/parts/plan.ts',
  ],
  marks: ['createHeldBack', 'held-back'],
  proof: ['apps/customer/src/next/live/lines/held-back.test.ts', 'apps/customer/src/next/ui/columns/sold-line.test.tsx'],
} satisfies Feature;
