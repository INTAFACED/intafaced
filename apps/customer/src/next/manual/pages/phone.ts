import type { Page } from '../kinds.ts';

export default {
  id: 'phone',
  title: 'On your phone, and the order book with Pro',
  part: 'Your desk',
  asked: [
    'phone',
    'mobile',
    'mobile app',
    'iphone',
    'android',
    'phone app',
    'pro',
    'pro mode',
    'advanced mode',
    'phone order book',
    'left handed',
  ],
  about: ['Phone', 'Pro on the phone'],
  opens: 'The phone shows the same account, the same trades and the same figures. Pro puts the order book beside the order.',
  parts: [
    {
      title: 'Find your way',
      has: [
        {
          ways: [
            ['At the foot', '**Home**, **Markets**, **Money** and **Activity**. The magnifier is Search.'],
            ['A trade', 'Press it on Home. **Close**, **Half** and **Stop loss** are right there.'],
            ['A new one', 'Press a market, then **Long** or **Short**.'],
            ['The chart', 'Turn the phone, or press **Make the chart large**.'],
          ],
        },
      ],
    },
    {
      title: 'Pro',
      has: [
        {
          steps: [
            'Press a market, then **Long** or **Short**.',
            'Switch on **Pro** at the top of the order. It stays on until you switch it off.',
            'Choose **Market**, **Limit**, **Stop** or **Ladder**.',
            'Press a price in the book, and it stands in the order.',
            'Press **Review**.',
          ],
        },
        'Left handed? The button on the book puts it on the other side. A press on **Size** in the book changes single sizes into sums.',
      ],
    },
    {
      title: 'What only the Desk has',
      has: [
        'Panels side by side, [depth, trade flow and large trades](read-a-market), exposure, and keys. Your indicators, lists and own words are the same on both.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['The first order asks once more.', 'Each device needs your permission to trade for you. It can’t take money out.'],
            ['Long and short start fresh.', 'If you change the side, the price, stop and target don’t come along.'],
            ['An order you didn’t send stays where you wrote it.', 'It doesn’t appear on your other device.'],
          ],
        },
      ],
    },
  ],
  next: ['first-trade', 'read-a-market', 'settings'],
} satisfies Page;
