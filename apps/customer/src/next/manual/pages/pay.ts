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
    'pay a shop',
    'QRIS',
    'payment link',
    'invoice',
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
            'Open Pay, or type `send 20 to` and their name in Search. That only fills in the form.',
            'Check the name and the amount. The app warns you if that name belongs to somebody new.',
            'Read the review: what leaves, what arrives and the fee.',
            'Hold the button. The money leaves your wallet.',
          ],
        },
        'The money comes from what [you can spend](money), never from Trading. If that isn’t enough, transfer some first.',
      ],
    },
    {
      title: 'Somebody who isn’t here yet',
      has: [
        'Choose **Send by link** and send them the link. Whoever opens it can collect the money, so send it only to that person. You can take it back until somebody has collected it, and after a week it comes back.',
      ],
    },
    {
      title: 'A shop in Indonesia',
      has: [
        {
          steps: [
            'Open Pay, press **Scan** and point it at the QRIS code at the till, or paste the code.',
            'Read the price in rupiah and dollars, with any charge or tip. At most 2% of it is ours, nothing on your first $300 a month if you trade here.',
            'Choose **Your wallet** or **Spending** and hold the button. The shop gets rupiah.',
          ],
        },
        'Only simulated shops can be paid. If a shop you know suddenly has another number, you’re warned first. If it can’t be paid, your dollars come back to where they were. Without an answer it never pays twice, and after 20 seconds **I paid another way** gets you the money back.',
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
        'A monthly price can include a place in your Telegram group or Discord server. Face to face, choose **Take a payment**: you type the sum, they scan it.',
        'Those dollars stay in your wallet. **Your dollars and suppliers** there pays invoices with them.',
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
  next: ['money', 'protected'],
} satisfies Page;
