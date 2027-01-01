import type { Page } from '../kinds.ts';

export default {
  id: 'card',
  title: 'Your card',
  part: 'Pay and get paid',
  asked: [
    'card',
    'cards',
    'wallet card',
    'debit card',
    'virtual card',
    'metal card',
    'card limit',
    'card limits',
    'freeze card',
    'freeze my card',
    'single-use card',
    'one-time card',
    'disposable card',
    'lost my card',
    'share a card',
    'shared card',
    'family card',
  ],
  about: ['Card', 'Metal card collection'],
  opens: 'The card pays straight from your wallet, up to limits that you set. Freezing it takes one press.',
  parts: [
    {
      title: 'Get it',
      has: [
        {
          steps: [
            'Put dollars [into your wallet](move-money), and open **Card**.',
            'Type the most for one purchase and for one day.',
            'Press **Create wallet card**. Within a minute the card is there.',
          ],
        },
        'The same two fields and **Save limits** change them later. The day starts again at midnight UTC.',
      ],
    },
    {
      title: 'Pay with it',
      has: [
        'Scan the code of a shop that sells with INTAFACED, and choose the card under **Pay with**. You hold the button for the price you see.',
      ],
    },
    {
      title: 'A card for one purchase',
      has: [
        'Press **New single-use card**, give it a name and the most it may pay. After one purchase it is over. If you don’t need it any more, press **End card**.',
      ],
    },
    {
      title: 'A card for somebody else',
      has: [
        {
          steps: [
            'Press **Share a card**, and type who pays with it, a name for the card and the most for one day.',
            'Press **Continue**, and check who it is.',
            'Press **Share card**. It pays from your wallet.',
          ],
        },
        'Above the limit you’re asked each time, and no answer is a no. **Stop** and their name, on the open card, takes it from them.',
      ],
    },
    {
      title: 'Something is wrong',
      has: [
        'Press **Freeze**. The card pays nothing until you press **Unfreeze**. Did somebody take your phone too? Then freeze [the whole account](sign-in), because a frozen card doesn’t sign anybody out.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['It is money that isn’t real.', 'No card comes by post, and no shop outside takes it.'],
            ['It never touches your trades.', 'If the wallet is short, the purchase is refused.'],
            [
              'An older card pays from Spending.',
              'Who has one keeps it, with its own limits. Only such a card can have a metal one beside it, and its steps are simulated too.',
            ],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open Card', desktop: { room: 'more', part: 'card' }, phone: { room: 'more', part: 'card' } },
  next: ['money', 'pay-a-shop', 'what-can-leave'],
} satisfies Page;
