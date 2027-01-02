import type { Feature } from '../../feature';

export default {
  name: 'What was sent',
  called: ['order receipt line', 'sent line', 'fast orders', 'several orders in a row', 'order went wrong', 'part fill', 'stop missing'],
  for: 'Says beside the work what became of every order, so the next can begin at once.',
  never: [
    'A refusal, part fill, missing stop or lost answer stays until seen.',
    'Covers no price, ticket, trade or button that pays, dims nothing, takes no key.',
    'It and the receipt show no other account’s orders.',
    'One-click trading is offered once, never beside a payment, never on by itself.',
  ],
  note: 'The first receipt opens whole, like Close all, Protect all and an order that never left.',
  reads: ['order', 'position', 'protection', 'price', 'account'],
  changes: ['setup'],
  on: { desktop: 'apps/customer/src/next/ui/desk/SentLine.tsx', phone: 'apps/customer/src/next/ui/phone/sent.tsx' },
  code: [
    'apps/customer/src/next/ui/sent/sent.ts',
    'apps/customer/src/next/ui/sent/line.ts#useLine',
    'apps/customer/src/next/ui/sent/judged.ts#useJudged',
    'apps/customer/src/next/ui/sent/judges.tsx',
    'apps/customer/src/next/ui/sent/by-hand.ts#goesSmall',
    'apps/customer/src/next/ui/account-scope.ts#useElsewhere',
  ],
  decides: ['useLine', 'useJudged', 'goesSmall', 'useElsewhere'],
  marks: ['useJudged', 'goesSmall', 'countHand', 'SentLine', 'PhoneSent'],
  proof: ['apps/customer/src/next/ui/sent/sent.test.tsx', 'apps/customer/src/next/ui/desk/late-news.test.tsx'],
} satisfies Feature;
