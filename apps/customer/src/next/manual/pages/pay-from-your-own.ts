import type { Page } from '../kinds.ts';

export default {
  id: 'pay-from-your-own',
  title: 'Pay from MetaMask or another wallet',
  part: 'Pay and get paid',
  asked: [
    'pay from metamask',
    'pay with metamask',
    'pay from my own wallet',
    'pay with my own wallet',
    'pay from another wallet',
    'pay from my wallet',
    'pay from a wallet i brought',
    'external wallet',
  ],
  about: ['Pay from a wallet you brought'],
  opens:
    'A wallet you connected, such as MetaMask, pays a person, a shop or a bill straight from its own dollars. Pay uses the wallet that is open.',
  parts: [
    {
      title: 'Pay with it',
      has: [
        {
          steps: [
            'Open your account at the top right, press **Your wallet** and choose yours. Not there yet? [Connect it](wallets) first.',
            'Open Pay. It shows the dollars in that wallet. Choose who or what you pay, and the amount.',
            'Read the review. It names the wallet, and what it has before and after.',
            'Hold the button, then confirm in the wallet. The first time it asks twice: to connect it, and to pay.',
          ],
        },
        'Nothing leaves before you confirm in the wallet. If you reject it there, nothing is paid. We send the payment and pay the network.',
      ],
    },
    {
      title: 'What it can pay',
      has: [
        {
          facts: [
            ['A person', 'by name, or when they ask you for money.'],
            ['A shop', 'by its code, also abroad, or with a [pass](shop-pass).'],
            ['A bill', 'that you [pay now](pay-a-shop).'],
          ],
        },
      ],
    },
    {
      title: 'What stays with your INTAFACED wallet',
      has: [
        'That is the one we made with you. Open it for these:',
        {
          facts: [
            ['Payments that repeat', 'every week or every month.'],
            ['**Send by link**', 'because that money waits until somebody collects it.'],
            ['Savings', 'and a payment that takes a part out of them.'],
            ['Your [card](card)', 'which draws on that wallet.'],
            ['A sale on **Take a payment**', 'whose page names that wallet.'],
          ],
        },
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['“You can spend” changes with the wallet.', 'It counts the dollars in the one that is open.'],
            [
              'Your limit for 24 hours is one for all your wallets.',
              'What you pay from one counts for the other, and a [freeze](protected) stops payments here from both.',
            ],
            ['A smart account can’t pay here.', 'Pay can’t take its signature, and says so before you type.'],
            ['Disconnected before it went out?', 'Then nothing was paid. Connect the wallet again and make a new payment.'],
            [
              'The one that wasn’t sent still counts in your limit.',
              'Leave it in Pay to free its amount sooner. Otherwise it is free shortly after its time is over.',
            ],
            ['Money that comes back', 'goes to the wallet that paid.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open Pay', desktop: { room: 'more', part: 'pay' }, phone: { room: 'more', part: 'pay' } },
  next: ['pay', 'pay-a-shop', 'wallets'],
} satisfies Page;
