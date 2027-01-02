import { MOD_WORDS } from '../../base/keys.ts';
import type { Page } from '../kinds.ts';

export default {
  id: 'drawing',
  title: 'Drawing on the chart',
  part: 'Find a trade',
  asked: [
    'drawing tools',
    'draw',
    'fibonacci',
    'trend line',
    'pitchfork',
    'regression channel',
    'elliott wave',
    'harmonic pattern',
    'callout',
  ],
  about: ['Drawing on the chart'],
  opens: 'Lines, levels, areas and patterns on a market’s chart. They stand on every chart of that market, and on the phone.',
  parts: [
    {
      title: 'Draw something',
      has: [
        'Open **Draw** and pick a tool, or name it in Search: `draw a horizontal ray`. Press once for each point, or pull from the first to the last. The star keeps a tool beside the chart’s other buttons.',
        {
          facts: [
            ['Snapping', `an end goes to the open, high, low or close it is almost on. Hold ${MOD_WORDS} for none.`],
            ['Shift', 'keeps a line level, upright or at 45°.'],
            ['A second one', `hold ${MOD_WORDS} and pull a line: the first stays where it is.`],
            ['**Keep the tool in hand**', 'under **Draw**, is for several in a row. Esc ends it.'],
            ['A picked drawing', 'has a bar with its colour, line style, width, copy, hide, lock and remove.'],
            [
              'Everything drawn here',
              'is listed under **Draw**, the newest first. Press one to go to it. Hide all, lock all and remove all stand above the list, and Undo takes back each of them.',
            ],
          ],
        },
        'A drawing is never an order. Moving one moves no stop loss.',
      ],
    },
    {
      title: 'Tools with more than two points, or with figures',
      has: [
        {
          facts: [
            ['Info line', 'a trend line that says the change, the distance, the candles and the time.'],
            [
              'Regression trend',
              'two presses, on the first and the last candle. The line lies closest to their closes, with two standard deviations on each side. R² says how much of the move it explains.',
            ],
            ['Pitchfork', 'three presses: where the move began, then the high and the low after it, in either order.'],
            ['Fib extension', 'three presses: where the move began, where it ended, and where the pullback ended.'],
            ['Path', 'press each turn. Press the last one again, or Enter, and it ends.'],
            ['Brush', 'press, draw and let go. It snaps to nothing.'],
            ['Callout', 'press the candle, then where the words stand.'],
            ['Elliott impulse and correction', 'press where the move began, then each turn. They are named 1 to 5, or A to C.'],
            ['XABCD pattern', 'five presses. It says how far each leg goes back over the one before, and D over X to A.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open the Desk', desktop: { room: 'desk' } },
  next: ['chart', 'volume', 'stop-loss'],
} satisfies Page;
