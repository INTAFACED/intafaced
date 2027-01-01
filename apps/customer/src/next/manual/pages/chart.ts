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
    'anchored vwap',
  ],
  about: ['Chart', 'VWAP from a candle', 'An indicator of your own'],
  opens:
    'The chart shows the price with whatever you put on it: indicators, drawings, and how much was traded at each price. You can also write an indicator of your own in one line.',
  parts: [
    {
      title: 'Chart on the phone',
      has: ['Turn the phone. The pencil draws as on the Desk. Drag a stop loss, take profit or order by its price. Release to review.'],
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
      title: 'VWAP from a candle',
      has: [
        'Take **VWAP from a candle** from **Draw**, or right-click a candle, and press where it should begin. On the phone it is behind the pencil. Drag its first point to begin elsewhere.',
        {
          facts: [
            ['VWAP', 'the average price paid since that candle, by volume.'],
            ['Bands', 'one, two or three standard deviations on each side.'],
            ['First 1h candles', 'the chart’s own candles don’t reach back to the start, so longer ones count what came before.'],
          ],
        },
        'Press the line and then **Alert** to be told when the price meets it. It needs every candle since its start, so the alert says until when it can be followed.',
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
