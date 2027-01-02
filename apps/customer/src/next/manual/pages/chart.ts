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
    'big dates',
    'economic calendar',
    'tradingview',
    'open in tradingview',
  ],
  about: ['Chart', 'Big dates', 'An indicator of your own'],
  opens:
    'The chart shows the price with whatever you put on it: indicators and drawings. You can also write an indicator of your own in one line.',
  parts: [
    {
      title: 'Chart on the phone',
      has: ['Turn the phone. The pencil draws as on the Desk. Drag a stop loss, take profit or order by its price. Release to review.'],
    },
    {
      title: 'Open in TradingView',
      has: [
        'Right-click the chart, or open **Indicators** on the phone’s chart. It opens the same market in a new tab, where your own drawings and scripts are. A market TradingView doesn’t show has no such link.',
      ],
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
        'It is one line of numbers, not a whole script. An alert can follow it: press its name on the chart, or choose **Formula** in a new alert.',
      ],
    },
  ],
  act: { words: 'Open the Desk', desktop: { room: 'desk' } },
  next: ['drawing', 'volume', 'find', 'desk', 'stop-loss'],
} satisfies Page;
