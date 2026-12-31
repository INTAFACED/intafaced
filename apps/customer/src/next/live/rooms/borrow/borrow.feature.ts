/** Practice dollars on coins a person keeps. Its engine is in `index.ts`, and what the wallet may sign in `asked.ts`. */
import type { Feature } from '../../../feature';

export default {
  name: 'Borrow',
  called: ['borrow', 'loan', 'my loan', 'credit line', 'pay back a loan'],
  for: 'Dollars on the BTC or HYPE a person keeps, without selling any: how much, what it costs, and the price at which the exchange would sell.',
  never: [
    'What is borrowed is never counted as money of theirs.',
    'The wallet signs only the sum and the coin that were read.',
    'A press without an answer is looked up first and never made a second time.',
  ],
  note: 'Offered only where the exchange says what is owed. The practice exchange says it only while its own switch is on.',
  reads: ['balance', 'account'],
  changes: ['balance'],
  code: ['apps/customer/src/next/live/rooms/borrow/index.ts#createBorrow', 'apps/customer/src/next/live/rooms/borrow/asked.ts#isAsked'],
  marks: ['Borrow', 'BorrowPhone'],
  proof: [
    'apps/customer/src/next/live/rooms/borrow/borrow.test.ts',
    'apps/customer/src/next/ui/rooms/borrow/words.test.ts',
    'apps/customer/src/next/live/money/borrowed.test.ts',
  ],
} satisfies Feature;
