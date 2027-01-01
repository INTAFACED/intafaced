import type { Feature } from '../../feature';

export default {
  name: 'Pro on the phone',
  called: ['pro', 'pro mode', 'advanced mode', 'phone order book', 'phone ladder', 'left handed'],
  for: 'Gives somebody who trades all day the order book beside the order on the phone, with every kind of order the desk has.',
  never: [
    'A touch on the book only fills a price in. Nothing is sent without the review.',
    'It is the desk’s own ticket: it works out no figure itself.',
    'Long and Short each keep an unsent order of their own, and no price, stop or target goes from one to the other.',
  ],
  note: 'One switch in the order page, remembered with the account. Its files come only once it is on.',
  reads: ['position', 'protection', 'order', 'price', 'balance', 'permission', 'rule', 'setup'],
  changes: ['ticket', 'setup'],
  on: { desktop: 'not on the desktop', phone: 'apps/customer/src/next/ui/phone/pro.tsx' },
  code: [
    'apps/customer/src/next/ui/phone/pro.tsx',
    'apps/customer/src/next/ui/phone/pro-book.tsx',
    'apps/customer/src/next/ui/phone/pro-way.ts',
    'apps/customer/src/next/ui/desk/parts/plan.ts#usePlan',
  ],
  proof: ['apps/customer/src/next/ui/phone/pro.test.tsx'],
} satisfies Feature;
