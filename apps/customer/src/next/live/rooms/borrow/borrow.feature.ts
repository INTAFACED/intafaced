/** Practice dollars on coins a person keeps. Its engine is in `index.ts`, and what the wallet may sign in `asked.ts`. */
import type { Feature } from '../../../feature';

export default {
  name: 'Borrow',
  called: ['borrow', 'loan', 'my loan', 'credit line', 'pay back a loan'],
  for: 'Dollars on the BTC or HYPE a person keeps, without selling any, and the way to pay them back.',
  never: [
    'What is borrowed is never counted as money of theirs.',
    'The wallet signs only the sum and the coin that were read.',
    'A press without an answer is looked up first and never made a second time.',
    'A payment offers one only once they switched it on with a limit, after all their own dollars, and each is signed by itself.',
  ],
  note: 'Offered only where the exchange says what is owed: the practice one, while its switch is on.',
  reads: ['balance', 'account'],
  changes: ['balance'],
  rooms: ['my/borrow'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/borrow/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/borrow/phone.tsx' },
  code: [
    'apps/customer/src/next/live/rooms/borrow/index.ts#createBorrow',
    'apps/customer/src/next/live/rooms/borrow/asked.ts#isAsked',
    'apps/customer/src/next/ui/rooms/borrow/to-pay.tsx#LoanFor',
  ],
  marks: ['Borrow', 'BorrowPhone'],
  proof: [
    'apps/customer/src/next/live/rooms/borrow/borrow.test.ts',
    'apps/customer/src/next/ui/rooms/borrow/words.test.ts',
    'apps/customer/src/next/ui/rooms/borrow/to-pay.test.tsx',
    'apps/customer/src/next/live/money/borrowed.test.ts',
  ],
} satisfies Feature;
