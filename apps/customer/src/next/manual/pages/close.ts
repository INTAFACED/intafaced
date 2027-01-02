import { defaults } from '../../ui/desk/shortcuts.ts';
import { key, type Page } from '../kinds.ts';

export default {
  id: 'close',
  title: 'Close, half and close all',
  part: 'Trade',
  asked: [
    'close',
    'close a trade',
    'close a position',
    'close half',
    'half',
    'close all',
    'close everything',
    'reverse',
    'flip',
    'flatten',
    'get out of a trade',
    'partial close',
  ],
  about: ['Close a trade', 'Turn a trade around'],
  opens:
    'Closing ends a trade at the price of now, and what it made or lost counts for good. You can close all of it, half of it, or every trade at once.',
  parts: [
    {
      title: 'Close one trade',
      has: [
        {
          ways: [
            [
              'Desk',
              'In **Positions**, press **Half** or **Close** in its row. A short press opens the review. Holding the button closes at once, without one.',
            ],
            ['Home and phone', 'Open the trade and press **Close half** or **Close**.'],
            ['Search', '`close btc`, `close half btc`'],
            [
              'Keyboard, Desk',
              `Select the row first. Hold ${key(defaults['Close market']!)} to close the trade, or press ${key(defaults['Close half']!)} for half. Both open the review.`,
            ],
          ],
        },
        `The review shows the expected price, the fee and what you make or lose after it. Confirm with ${key('Enter')} on the Desk. On Home and the phone, hold the button.`,
      ],
    },
    {
      title: 'Close everything',
      has: [
        `Type \`close everything\`, or press ${key(defaults['Close all']!)} on the Desk. One review lists every trade.`,
        'Orders that wait in other markets stay. Tick **Also cancel the waiting orders** in the review, or type `close all and cancel all`, and they go too. If one fills in that moment, the receipt names the trade that is open.',
        'Each market closes by itself. If one refuses, that trade stays open and keeps its [stop loss](stop-loss), and the app names it.',
      ],
    },
    {
      title: 'Turn it around',
      has: [
        `${key(defaults['Reverse position']!)} closes a long and opens a short of the same size, or the other way round. You pay the [fee](fees) for both.`,
      ],
    },
    {
      title: 'What happens to your stop',
      has: [
        {
          facts: [
            ['You close all of it:', 'the stop loss and the take profit of that trade are cancelled.'],
            ['You close half:', 'the stop goes on protecting what is left.'],
            [
              'An entry order is still waiting:',
              'it can open the trade again. The review says so if it is cancelled too. If not, cancel it under **Open orders**.',
            ],
          ],
        },
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'The price can differ a little.',
              'A close goes out at the market. The review names the worst price it accepts, so in a fast market a part can stay open.',
            ],
            ['A gain on the screen is before the closing fee.', 'The review shows the result after it.'],
            [
              'You can always get out.',
              'No limit or pause that you set for yourself stops a close, and neither does a [frozen account](protected).',
            ],
          ],
        },
      ],
    },
    {
      title: 'How you know it worked',
      has: ['The row leaves **Positions**, and the trade stands under **History** with its result.'],
    },
  ],
  act: { words: 'Show my open trades', desktop: { room: 'desk' } },
  next: ['stop-loss', 'walk-away', 'fees'],
} satisfies Page;
