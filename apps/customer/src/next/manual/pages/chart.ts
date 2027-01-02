import { MOD_WORDS } from '../../base/keys.ts';
import type { Page } from '../kinds.ts';

export default {
  id: 'chart',
  title: 'The chart and your own indicator',
  part: 'Find a trade',
  asked: [
    'chart',
    'charts',
    'indicators',
    'own indicator',
    'custom indicator',
    'pine script',
    'formula',
    'point of control',
    'value area',
    'big dates',
    'economic calendar',
    'drawing tools',
    'fibonacci',
    'trend line',
  ],
  about: ['Chart', 'Big dates', 'Drawing on the chart', 'An indicator of your own'],
  opens:
    'The chart shows the price with whatever you put on it: indicators, drawings, and how much was traded at each price. You can also write an indicator of your own in one line.',
  parts: [
    {
      title: 'Chart on the phone',
      has: ['Turn the phone. The pencil draws as on the Desk. Drag a stop loss, take profit or order by its price. Release to review.'],
    },
    {
      title: 'Big dates on the time axis',
      has: [
        'A small diamond marks when something is published that moves whole markets: a rate decision of the Fed or the ECB, US inflation, US jobs, and for oil the weekly US inventories. Press it for the time on your clock and the publisher’s own page.',
        'What comes within a day stands at the end of the axis, and on the phone under the chart.',
        'The dates are the publishers’ own. One that was moved says so, and so does one that we couldn’t confirm. Forecasts and company results aren’t here.',
      ],
    },
    {
      title: 'Drawing',
      has: [
        'Open **Draw** and pick a tool, or name it in Search: `draw a horizontal ray`. Press once for each point, or pull from the first to the last. The star keeps a tool beside the chart’s other buttons.',
        {
          facts: [
            ['Snapping', `an end goes to the open, high, low or close it is almost on. Hold ${MOD_WORDS} for none.`],
            ['Shift', 'keeps a line level, upright or at 45°.'],
            ['Fib extension', 'three presses: where the move began, where it ended, and where the pullback ended.'],
          ],
        },
        'A drawing is never an order. Moving one moves no stop loss.',
      ],
    },
    {
      title: 'Volume at each price',
      has: [
        'On a chart, open **Indicators** and choose **Volume profile**: of what is on the screen, or of each day. For a range of your own, take it from **Draw** and pull from the first candle to the last.',
        {
          facts: [
            ['POC', 'the price at which most was traded.'],
            ['VAH and VAL', 'the top and the bottom of the value area, which holds 70% of the volume.'],
            [
              '5m candles',
              'what it is worked out from. The exchange says how much was traded in each candle, not at which price, so each one’s volume is spread evenly from its low to its high. Finer candles come closer, and the finest that reach back far enough are used.',
            ],
          ],
        },
      ],
    },
    {
      title: 'An indicator of your own',
      has: [
        'On a chart, open **Indicators**, choose **Write a formula** and give it a name. Search takes a formula too: `ema(close, 20) - ema(close, 50) as EMA gap`.',
        {
          facts: [
            ['Prices', '`open`, `high`, `low`, `close`, `hl2`, `hlc3`, `ohlc4` and `volume`. `close[1]` is the candle before.'],
            [
              'Over a length',
              '`sma`, `ema`, `rma`, `wma`, `rsi`, `stdev`, `highest`, `lowest`, `change`, as in `rsi(close, 14)`. Also `atr(14)` and `supertrend(10, 3)`.',
            ],
            ['Joined', '`+ - * /`, `max`, `min`, `abs`, `crossover`, `crossunder`, `and`, `or`, `not`, and `close > open ? 1 : 0`.'],
            ['Where it stands', 'on the price when it is a price itself, else below the chart.'],
          ],
        },
        'It is one line of numbers, not a whole script. An alert can’t follow it yet.',
      ],
    },
  ],
  act: { words: 'Open the Desk', desktop: { room: 'desk' } },
  next: ['find', 'desk', 'stop-loss'],
} satisfies Page;
