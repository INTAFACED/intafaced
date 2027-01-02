import type { Page } from '../kinds.ts';

export default {
  id: 'borrow',
  title: 'Borrow dollars on your coins',
  part: 'Your money',
  asked: ['borrow', 'borrow dollars', 'loan', 'a loan', 'my loan', 'credit line', 'collateral', 'repay', 'pay back a loan', 'interest'],
  about: ['Borrow'],
  opens:
    'Get dollars for your BTC or HYPE without selling any. Your coins back the loan, and the exchange can sell them if their price falls far enough.',
  parts: [
    {
      title: 'Take a loan',
      has: [
        {
          steps: [
            'You need BTC or HYPE in Trading. If you have none, [buy some](buy-a-coin) first.',
            'Type `borrow` in Search and open it. It shows how much you can borrow.',
            'Type an amount. Below it stands how much of your coin is locked, and the price at which the exchange can sell it.',
            'Hold the button with the amount until it is full. The dollars are in Trading at once.',
          ],
        },
        'To spend them, [transfer them](money) to your wallet. That costs a fee, which you see first.',
      ],
    },
    {
      title: 'When a shop costs more than you have',
      has: [
        'Under **Loan at checkout**, say the most you want to owe and press **Turn on**. A shop payment you can’t cover then offers a loan for just what is missing. Your wallet, savings and free dollars in Trading go first. You see what it costs and hold to take each one.',
      ],
    },
    {
      title: 'What it costs',
      has: [
        'Interest is charged every hour until you repay. The page shows the rate for a year and what that makes a day. The rate can change while the loan stands.',
      ],
    },
    {
      title: 'Pay it back',
      has: [
        'Under **Repay**, type an amount or press **Repay all**. It is paid from free dollars in Trading. Your coins are released as you repay. There is no date by which you have to.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'You can lose your coins.',
              'If their price falls to the one on the page, the exchange can sell some or all of them, and below the market price.',
            ],
            ['That price comes closer by itself.', 'Interest adds to what you owe. Borrow less, or repay a part, to move it away.'],
            [
              'You hear of it before.',
              'Home says so once the price is under 10% away. Your phone gets a message there, and again at 5% and 2%, if you allowed them.',
            ],
            ['You hear of a sale.', 'Your phone, Borrow and Activity say what was sold and how much that took off your loan.'],
            ['Locked coins can’t be sold', 'until you repay.'],
            ['Borrowed dollars aren’t yours.', 'The app never counts them in what you have.'],
            ['A lost answer never makes a second loan.', 'Press again, and it first finds out what happened to the last one.'],
          ],
        },
      ],
    },
    {
      title: 'How you know it worked',
      has: ['**Amount owed** shows the loan and your locked coins. After **Repay all** it is gone.'],
    },
  ],
  act: { words: 'Open Borrow', desktop: { room: 'more', part: 'borrow' }, phone: { room: 'more', part: 'borrow' } },
  next: ['money', 'buy-a-coin', 'leverage'],
} satisfies Page;
