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
            'Check the name and the amount. The app says so if that name belongs to somebody else than last time.',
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
        'Choose **Send by link** and send them the link. Whoever opens it can collect the money, so send it only to that person. You can take it back until somebody has collected it, and after a week it comes back by itself.',
      ],
    },
    {
      title: 'A shop in Indonesia',
      has: [
        {
          steps: [
            'Open Pay and scan the QRIS code at the till, or press **Pay a shop in Indonesia**.',
            'Read the price in rupiah, what it costs you in dollars, and the rate. Cents are rounded up.',
            'Hold the button. The dollars leave Spending and the shop gets rupiah.',
          ],
        },
        'Only simulated shops can be paid so far, and every screen says so. If the shop can’t be paid, your dollars come back. If no answer comes, the app looks it up and never pays twice. After 20 seconds you can press **I paid another way**, and you get it back.',
      ],
    },
    {
      title: 'Ask somebody for money',
      has: [
        {
          ways: [
            [
              'One person',
              '**Request money**, or type `ask` and their name `for 20` in Search on Home. They pay it with one press, or decline.',
            ],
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
            'Press **Create link**. Send it, or put it on your page.',
            'Whoever opens it pays into your wallet, with or without an account here.',
          ],
        },
        'A monthly price can include a place in your Telegram group or Discord server. If somebody stands in front of you, choose **Take a payment**: you type the sum, and they scan it.',
        'What a shop takes that way stays in its wallet as dollars. **Your dollars and suppliers** on that page opens what you have, and **Pay a supplier** sends it on by name. You write the invoice’s number, and if you paid it before, you read that first. Your private payments aren’t listed there.',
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
      has: [
        'The payment stands under **Recent payments** on Pay, and on the phone under **Payments**. Once it has arrived, it says so there.',
      ],
    },
  ],
  act: { words: 'Open Pay', desktop: { room: 'more', part: 'pay' }, phone: { room: 'more', part: 'pay' } },
  next: ['money', 'protected'],
} satisfies Page;
