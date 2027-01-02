/** Practice dollars on coins a person keeps. Its engine is in `index.ts`, and what the wallet may sign in `asked.ts`. */
import type { Feature } from '../../../feature';

export default {
  name: 'Borrow',
  called: ['borrow', 'loan', 'my loan', 'credit line', 'pay back a loan'],
  for: 'Dollars on the BTC or HYPE a person keeps, without selling any, and the way to pay them back.',
  never: [
    'Borrowed money is never counted as theirs.',
    'The wallet signs only the sum and the coin that were read.',
    'An unanswered press is looked up, never made twice.',
    'A yes after they went back changes nothing.',
    'Borrowing takes a hold, as payments do.',
    'No payment offers one until switched on with a limit.',
    'Each liquidation step and sale is told once.',
  ],
  note: 'Only where the exchange lends, behind its switch.',
  reads: ['balance', 'account'],
  changes: ['balance'],
  rooms: ['my/borrow'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/borrow/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/borrow/phone.tsx' },
  code: [
    'apps/customer/src/next/live/rooms/borrow/index.ts#createBorrow',
    'apps/customer/src/next/live/rooms/borrow/asked.ts#isAsked',
    'apps/customer/src/next/live/rooms/borrow/sold.ts#lastSold',
    'apps/customer/src/next/live/lines/loan.ts#createLoanLine',
    'apps/customer/src/next/ui/rooms/borrow/to-pay.tsx#LoanFor',
  ],
  marks: ['Borrow', 'BorrowPhone'],
  proof: [
    'apps/customer/src/next/live/rooms/borrow/borrow.test.ts',
    'apps/customer/src/next/live/rooms/borrow/sold.test.ts',
    'apps/customer/src/next/live/money/loan-sold.test.ts',
    'apps/customer/src/next/live/lines/loan.test.ts',
    'apps/customer/src/next/ui/rooms/borrow/words.test.ts',
    'apps/customer/src/next/ui/rooms/borrow/to-pay.test.tsx',
    'apps/customer/src/next/live/money/borrowed.test.ts',
  ],
} satisfies Feature;
