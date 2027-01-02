import type { Feature } from '../../feature';

export default {
  name: 'What was sent',
  called: ['order receipt line', 'sent line', 'fast orders', 'several orders in a row', 'order went wrong', 'part fill', 'stop missing'],
  for: 'Says beside the work what became of every order, so that the next one can begin at once.',
  never: [
    'A refusal, a part fill, a missing stop and a lost answer stay until somebody has seen them, whatever is sent after them.',
    'It covers no price, order form or open trade, dims nothing and takes no key.',
    'Nobody sees another account’s orders in it.',
    'One-click trading is offered once, and never on by itself.',
  ],
  note: 'The first receipt opens whole, and so do Close all, Protect all and an order that never left.',
  reads: ['order', 'position', 'protection', 'price', 'account'],
  changes: ['setup'],
  on: { desktop: 'apps/customer/src/next/ui/desk/SentLine.tsx', phone: 'apps/customer/src/next/ui/phone/sent.tsx' },
  code: [
    'apps/customer/src/next/ui/sent/sent.ts',
    'apps/customer/src/next/ui/sent/line.ts',
    'apps/customer/src/next/ui/sent/judged.ts',
    'apps/customer/src/next/ui/sent/judges.tsx',
    'apps/customer/src/next/ui/sent/by-hand.ts#goesSmall',
  ],
  marks: ['useJudged', 'goesSmall', 'countHand', 'SentLine', 'PhoneSent'],
  proof: ['apps/customer/src/next/ui/sent/sent.test.tsx', 'apps/customer/src/next/ui/desk/late-news.test.tsx'],
} satisfies Feature;
