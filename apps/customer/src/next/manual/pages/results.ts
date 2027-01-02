import type { Page } from '../kinds.ts';

export default {
  id: 'results',
  title: 'Your results, notes and tax report',
  part: 'Trade',
  asked: [
    'results',
    'my results',
    'win rate',
    'profit factor',
    'average win',
    'average loss',
    'journal',
    'trade journal',
    'trade history',
    'history',
    'r multiple',
    'average r',
    'note',
    'trade note',
    'setup',
    'playbook',
    'tax report',
    'taxes',
    'tax',
  ],
  answers: [
    {
      title: 'Its history says what closed it',
      says: 'On the Desk, open **History** and **Closed trades**, and read **Closed by**. Elsewhere open Activity and press the trade. Mostly it was the stop loss, the take profit or a liquidation.',
      asked: [
        'why was my trade closed',
        'why did my trade close',
        'who closed my trade',
        'what closed my trade',
        'why is my trade gone',
        'where is my trade gone',
      ],
    },
  ],
  about: ['Trade results', 'One trade’s story', 'Trade notes and setups', 'Tax report', 'What the account says'],
  opens: 'See what your closed trades made after every cost, and which of them earned it. A trade counts once, when all of it is closed.',
  parts: [
    {
      title: 'Find them',
      has: [
        {
          ways: [
            ['Desk', 'Press **History** under the chart, then **Results** for the sums or **Closed trades** for each one.'],
            ['Laptop', 'Open Activity. It also shows each day, your best trade and your worst.'],
            ['Phone', 'Open Activity. **Your results** stand at the top.'],
            ['Search', '`win rate`, `fees this month` or `how do I trade`.'],
          ],
        },
        'On the Desk you can look at one market, side or setup. **Compare by** puts them next to each other, also by weekday or by how long you held.',
      ],
    },
    {
      title: 'What the figures mean',
      has: [
        {
          facts: [
            ['**Win rate**', 'is how many trades in a hundred made money.'],
            ['**Average win**, **Average loss**', 'are what one of each brought. Few large wins can beat many small losses.'],
            ['**Profit factor**', 'is all wins divided by all losses. Above 1 you made money.'],
            [
              '**Average R**',
              'is what you made for each dollar that could be lost at your first [stop loss](stop-loss). A trade without one isn’t counted.',
            ],
            ['**Max drawdown**', 'is the deepest fall from a high point of your results.'],
          ],
        },
        'Under 20 trades, these figures say little about the next one. The page tells you so.',
      ],
    },
    {
      title: 'One trade from start to end',
      has: [
        'In Activity, press a trade that has ended, then **The whole trade**. You see each fill, every [fee](fees), your stop and what it risked, and what was left.',
      ],
    },
    {
      title: 'Write down why',
      has: [
        'Press **+ Note** on the order, or **Note** beside a closed trade. Say why, and give the setup a name, such as “breakout”. After that you can see what each setup earns. Only you read your notes.',
      ],
    },
    {
      title: 'A file for your taxes',
      has: [
        'Type `tax report` in Search. Choose how the cost of a coin is worked out, and a currency, then press **Download tax report** under the year. It lists figures. What you owe, somebody who knows your country’s rules has to say.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['Open trades don’t count here.', 'What they stand at now is on Home and on the Desk.'],
            ['A small loss at the same price', 'is the fee, once for opening and once for closing.'],
            ['A coin that came from elsewhere', 'has no cost in the tax report. The report says that it isn’t known.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open Activity', desktop: { room: 'activity' }, phone: { room: 'activity' } },
  next: ['share-and-replay', 'fees', 'own-limits'],
} satisfies Page;
