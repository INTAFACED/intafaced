import type { Page } from '../kinds.ts';

export default {
  id: 'order-types',
  title: 'Order types',
  part: 'Trade',
  asked: [
    'order types',
    'order type',
    'market order',
    'limit order',
    'limit',
    'stop entry',
    'breakout entry',
    'breakout',
    'buy stop',
    'post only',
    'take profit',
    'several targets',
    'targets',
    'twap',
    'spread over time',
    'ladder',
    'scale in',
    'scale out',
    'reduce only',
  ],
  about: [
    'Order ticket',
    'Stop entry',
    'Several targets',
    'Spread orders',
    'Ladder of orders',
    'Open orders',
    'TWAP orders from another app',
    'Dollars in another dollar coin',
  ],
  opens:
    'The order type decides when your order fills and at what price. Market fills now, Limit waits for your price or better, and Stop Entry waits for the price to break through a level.',
  parts: [
    {
      title: 'Which one do you want?',
      has: [
        {
          table: [
            ['You want to', 'Choose'],
            ['Get in now', '**Market**'],
            ['Buy lower, or sell higher, than now', '**Limit**'],
            ['Buy once it breaks above a level, or sell once it breaks below', '**Stop Entry**'],
            ['Get in or out bit by bit', '**+ Ladder** or **Spread over time**'],
          ],
        },
        'The first three stand side by side at the top of the ticket. The rest are in the form below, some of it under **Details**.',
      ],
    },
    {
      title: 'What each one does',
      has: [
        {
          facts: [
            [
              'Market',
              'takes the best prices on offer. A large order moves through several of them: the review shows the expected price and the worst one.',
            ],
            [
              'Limit',
              'never fills at a worse price than yours, but may never fill. With **Post only** it is sent only if it waits, which usually costs a lower [fee](fees).',
            ],
            [
              'Stop Entry',
              'needs a **Trigger price** above now for a long, below now for a short. Once the price gets there it goes in by itself at the market, also with the app closed. Press **+ Limit** to cap the price: then it can also miss.',
            ],
            ['+ Ladder', 'splits one size over several limit orders between two prices. You review them once.'],
            [
              'Spread over time',
              'sends a large order in small parts, so that it moves the price less. It goes on with the app closed, and never adds up to more than you confirmed. If our service is down the rest waits, and what filled keeps its stop loss at the exchange.',
            ],
          ],
        },
      ],
    },
    {
      title: 'Take profit in one or more parts',
      has: [
        {
          steps: [
            'Press **+ Take profit** on the ticket and type a price, or press one of the percentages.',
            'For a second one, press **+ Add take profit**. Each closes its own share of the trade.',
            'Your [stop loss](stop-loss) guards whatever is left.',
          ],
        },
        'Together they never close more than the trade.',
      ],
    },
    {
      title: 'In Search',
      has: [
        {
          ways: [
            ['Market', '`long btc $500 stop 2%`'],
            ['Limit', '`long btc $500 at 45000 stop 44000`'],
            ['Stop entry', '`buy btc above 90000 $500 stop 2%`'],
          ],
        },
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['A waiting order isn’t a trade.', 'It stands under **Open orders** until it fills, and you can change or cancel it there.'],
            ['A waiting order holds some of your money,', 'so less is free for others.'],
            [
              'A TWAP you started in another app runs on here.',
              'It stands under **Open orders** with its size, what is done and when it ends. A close or a stop loss doesn’t stop it: stop it in that app.',
            ],
            ['Some markets count in another dollar coin.', 'USDH, for example. You still type and read dollars.'],
            ['A breakout can turn back.', 'The stop entry has filled by then, so give it a stop loss.'],
            [
              '**Reduce only** never opens a trade.',
              'Choose it when an order is only meant to make one smaller. With **Post only** beside it, a limit close only waits.',
            ],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open the ticket', desktop: { room: 'desk' } },
  next: ['stop-loss', 'close', 'fees'],
} satisfies Page;
