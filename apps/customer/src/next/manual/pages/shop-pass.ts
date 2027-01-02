import type { Page } from '../kinds.ts';

export default {
  id: 'shop-pass',
  title: 'Pay a shop that doesn’t take us',
  part: 'Pay and get paid',
  asked: ['shop pass', 'gift card', 'voucher', 'barcode', 'pass at the till', 'what is left on a pass'],
  about: ['Shop pass'],
  opens: 'A pass pays for what you buy in one shop. It costs what it is worth, out of your wallet, and has a code for the till.',
  parts: [
    {
      title: 'Buy one at the till',
      has: [
        {
          steps: [
            'Open **Shop passes** from Pay or Search, choose the shop and type the price at its till.',
            'If there is no pass for exactly that price, choose the next smaller or larger one. You see what is still to pay, or what stays on the pass.',
            'Hold. The code appears within seconds.',
            'Press **Show at the till**.',
          ],
        },
        'Only simulated shops sell passes so far. If your wallet is short, the form offers what you have in Trading, with its fee.',
      ],
    },
    {
      title: 'What is left on it',
      has: [
        'After paying, press the button that says what you paid with it, or **Update from receipt** and type what the receipt says is left. This only records it: no money moves. What is left stands in [Money](money) and under **Shop passes**.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'No pass comes:',
              'your dollars go back to your wallet as soon as its maker says so, usually within minutes, and after a day at the latest. A late code is never shown.',
            ],
            ['A pass works only in its shop.', 'Once it is ready it isn’t paid back.'],
            ['Without a connection', 'a code you have opened stays while the app is open.'],
            ['While your account is frozen', 'no code is shown.'],
          ],
        },
      ],
    },
    {
      title: 'How you know it worked',
      has: ['The pass shows its code. You find it again in Activity, and in Search under the name of the shop.'],
    },
  ],
  act: { words: 'Open Shop passes', desktop: { room: 'more', part: 'passes' }, phone: { room: 'more', part: 'passes' } },
  next: ['pay', 'money'],
} satisfies Page;
