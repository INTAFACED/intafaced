import type { Page } from '../kinds.ts';

export default {
  id: 'pay',
  title: 'Pay a person and get paid',
  part: 'Pay and get paid',
  asked: [
    'pay',
    'pay a friend',
    'pay a person',
    'send money',
    'send money to a friend',
    'get paid',
    'request money',
    'ask for money',
    'split a bill',
    'payment link',
    'invoice',
    'send an invoice',
    'make an invoice',
    'subscription',
  ],
  about: ['Pay a person', 'Get paid'],
  opens:
    'You can pay somebody by name, by address or with a link, and ask them for money the same way. If you sell something, one link takes the payment, once or every month.',
  parts: [
    {
      title: 'Pay somebody',
      has: [
        {
          steps: [
            'Open Pay, or type `send 20 to` and their name in Search.',
            'Check the name and the amount. The app warns you if that name belongs to somebody new.',
            'Read the review: what leaves, what arrives and the fee.',
            'Hold the button. The money leaves your wallet.',
          ],
        },
        'The money comes from what [you can spend](money), never from Trading. You can also [pay from MetaMask](pay-from-your-own).',
      ],
    },
    {
      title: 'Somebody who isn’t here yet',
      has: [
        'Choose **Send by link** and send them the link. Whoever opens it can collect the money, so send it only to that person. You can take it back until somebody has collected it, and after a week it comes back.',
      ],
    },
    {
      title: 'A shop that isn’t here yet',
      has: [
        {
          steps: [
            'In Pay choose **A shop that isn’t here yet** and type the price.',
            'The owner scans your code with their phone and opens an account. The price stands in their till.',
            'They press **Show code**. Press **Scan the shop’s code**, check the name and the price, and pay.',
          ],
        },
        'The shop can change the price. You pay what you read in the review.',
      ],
    },
    {
      title: 'Ask somebody for money',
      has: [
        {
          ways: [
            ['One person', '**Request money**, or type `ask` and their name `for 20` in Search on Home.'],
            ['Several', '**Split a bill**, or type `split 60` there. You see who has paid.'],
          ],
        },
      ],
    },
    {
      title: 'Get paid for what you sell',
      has: [
        {
          steps: [
            'Type `get paid` in Search.',
            'Say what you sell and for how much: once, every week or every month.',
            'Press **Create link** and send it.',
            'Whoever opens it pays into your wallet, with or without an account here.',
          ],
        },
        'A monthly price can include a place in your Telegram group or Discord server. Face to face, [take a payment](sell): you type the sum, they scan it.',
        '**Send an invoice** there names the customer, the lines and a due date, and adds up the total. **Your dollars and suppliers** pays the invoices you get.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['A payment that has arrived can’t be taken back.', 'Ask the other person to send it back.'],
            [
              'Paying twice:',
              'one form pays once, however often you press. If an answer is late, the app finds out before anything is sent again.',
            ],
            [
              'Another wallet for your payment links counts after 24 hours.',
              'You are told at once and can stop it until then. Lost the old wallet? Press **Pause all my links**.',
            ],
            ['Another coin pays nothing:', 'send it back from the link.'],
            ['You can pay less than you have.', 'A limit you set for a day holds here too.'],
            ['While your account is frozen, nothing goes out.', 'What was due in that time isn’t paid later by itself: you say yes again.'],
          ],
        },
      ],
    },
    {
      title: 'How you know it worked',
      has: ['The payment stands under **Recent payments** on Pay, on the phone under **Payments**, and says when it has arrived.'],
    },
  ],
  act: { words: 'Open Pay', desktop: { room: 'more', part: 'pay' }, phone: { room: 'more', part: 'pay' } },
  next: ['shop-pass', 'money', 'protected'],
} satisfies Page;
