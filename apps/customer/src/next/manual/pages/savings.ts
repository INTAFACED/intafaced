import type { Page } from '../kinds.ts';

export default {
  id: 'savings',
  title: 'Interest on spare dollars',
  part: 'Your money',
  asked: ['savings', 'earn', 'yield', 'apy', 'apr', 'interest on dollars', 'savings account'],
  about: ['Savings'],
  opens: 'Savings lends out the dollars in your wallet that you don’t need right now. It isn’t a bank account: you can lose some of them.',
  parts: [
    {
      title: 'Switch it on',
      has: [
        {
          steps: [
            'Put dollars [into your wallet](move-money), and open **Savings**.',
            'Choose how much stays in the wallet, under **Keep in wallet**.',
            'Press **Turn on savings**. What is above that goes in by itself, also later.',
          ],
        },
        'The page says the rate of now, the most that can go in, and every deposit and withdrawal. We pay the network’s fees.',
      ],
    },
    {
      title: 'Get it back',
      has: [
        'A payment from your wallet takes what it needs out of savings. For everything, press **Turn off and withdraw all**. It comes back to your wallet.',
        'If another wallet was open at that moment, one signature is left. Open your INTAFACED wallet and press **End approval**. It ends your approval for deposits.',
      ],
    },
    {
      title: 'See what can go wrong',
      has: [
        'The borrower here is one we simulate, and none of it is real money. Under **Simulate** you can try a month of interest, and the two bad cases below.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['A borrower may not pay back.', 'Then everyone in the pool shares the loss, you too.'],
            ['It can be stuck for a while.', 'If everything is lent out, nothing can be withdrawn until borrowers repay.'],
            ['The rate changes.', 'What the page says a year pays is true today. Nobody guarantees it.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open Savings', desktop: { room: 'more', part: 'savings' }, phone: { room: 'more', part: 'savings' } },
  next: ['money', 'move-money', 'borrow'],
} satisfies Page;
