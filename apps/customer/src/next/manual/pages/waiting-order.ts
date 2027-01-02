import type { Page } from '../kinds.ts';

export default {
  id: 'waiting-order',
  title: 'An order that waits for its moment',
  part: 'Trade',
  asked: [
    'waiting order',
    'conditional order',
    'order that waits',
    'if this then that',
    'indicator order',
    'order on rsi',
    'order on funding',
    'wait for a price',
    'when a candle closes',
  ],
  about: ['Orders that wait for the market'],
  opens:
    'Write down an order and the moment it is for, such as a candle that closes above a price. When it comes we ask you before we send it.',
  parts: [
    {
      title: 'Set one',
      has: [
        {
          steps: [
            'Open Search and type it in one line, or press **Wait for a price** under **Open orders** on the Desk.',
            'Read how it was understood, what the order could lose, and until when it waits.',
            'Press Enter, or the line on the phone.',
          ],
        },
        'These work:',
        '`buy eth $500 stop 2% if btc rises to 52000`',
        '`buy eth $500 stop 2% if the 4h rsi closes below 30`',
        '`close half btc when funding goes above 0.02%`',
      ],
    },
    {
      title: 'When it happens',
      has: [
        'You are told that it happened, and when. Press **Review**, look at the price of now, and confirm. Or press **Let it pass**.',
        'A stop that you typed as a distance, such as 2%, is worked out from the price at that moment.',
        'An order that only makes a trade smaller can also go without asking: choose **Send it by itself…** when you set it. That works only while a page of yours is open.',
      ],
    },
    {
      title: 'Look after it',
      has: [
        'It stands under **Open orders** and says **Asks you**. One that goes without asking says **Sends itself**. The cross takes it away.',
      ],
    },
    {
      title: 'Which one do you need?',
      has: [
        {
          table: [
            ['You want', 'Use'],
            ['To get in at a better price, by itself', 'A [limit order](order-types)'],
            ['To get in on a breakout, by itself', 'A [stop entry](order-types)'],
            ['To get out of a loss, by itself', 'A [stop loss](stop-loss)'],
            ['Only to hear about a price', 'An [alert](walk-away)'],
            ['To be asked first, or to wait for an indicator', 'This one'],
          ],
        },
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['It protects nothing.', 'If you don’t answer, nothing happens. Use a stop loss for a trade that is open.'],
            ['It ends after three days.', 'The line says the day and the time.'],
            [
              'We keep looking with the app closed.',
              'That is for one that asks you. If nobody could look for a while, it says from when to when.',
            ],
            ['The price can have moved on.', 'You answer later than it happened, so read the new price before you confirm.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open the Desk', desktop: { room: 'desk' } },
  next: ['order-types', 'stop-loss', 'walk-away'],
} satisfies Page;
