import { key, type Page } from '../kinds.ts';

export default {
  id: 'find',
  title: 'Find a trade: Search and Scanner',
  part: 'Find a trade',
  asked: [
    'search',
    'scanner',
    'scan',
    'scans',
    'market scanner',
    'screener',
    'find a trade',
    'command bar',
    'rsi',
    'open interest',
    'watchlist',
  ],
  about: ['Search', 'Scanner and saved scans', 'Chart', 'Watchlist', 'Markets and a coin’s page'],
  opens:
    'Search takes you to any market, answer or action from a few words. The Scanner on the Desk compares all markets in one list, and keeps the conditions you look for.',
  parts: [
    {
      title: 'Search',
      has: [
        `Press ${key('Mod+K')} on a laptop, or the magnifier on the phone. Type what you want:`,
        {
          ways: [
            ['A market', '`eth`'],
            ['A question', '`show me coins down today`, `what can hurt me`'],
            ['A trade', '`long eth risk 50 stop 3%`'],
            ['A word', '`what is funding` opens its page here.'],
          ],
        },
        'A trade or a payment always stops at a review. If Search doesn’t understand you, it says so, and sends nothing.',
      ],
    },
    {
      title: 'Open the Scanner',
      has: [
        'On the Desk, type `scanner` in Search, or choose **Scan** among the [ready-made desks](desk). The phone has no Scanner. A scan you saved can still send its matches there.',
      ],
    },
    {
      title: 'Read a row',
      has: [
        {
          facts: [
            ['vs BTC', 'how far the market went compared with Bitcoin. Above zero, it is stronger.'],
            ['Vol 1h', 'the last full hour against an average hour. 2× means twice the usual trading.'],
            ['OI', 'how the number of open contracts changed. Rising means that new money comes in.'],
            ['Funding/yr', 'what a long pays for a year at the rate of now. See [funding](fees).'],
          ],
        },
        'Press the head of a column to sort by it. Press a row to see its chart. Your half-written order stays as it is.',
      ],
    },
    {
      title: 'Keep what you look for',
      has: [
        {
          steps: [
            'Press the button with the sliders at the top of the Scanner.',
            'Set your conditions, for example volume of at least 2×, or an RSI below 30. Only markets that meet all of them stay in the list.',
            'Give it a name and save it. From then on Search finds it by that name.',
            'Press the bell beside it to be told of new matches, also with the app closed.',
          ],
        },
      ],
    },
    {
      title: 'Chart on the phone',
      has: ['Turn the phone. The pencil draws as on the Desk. Pull a stop, target or order by its price: letting go opens the review.'],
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
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['– means not known yet,', 'never zero. Such a market counts as no match.'],
            ['A match is no advice.', 'It says what the price did, not what it will do.'],
            ['Small markets jump.', 'Set the least volume at the top, or a tiny coin leads every list.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open the Scanner', desktop: { room: 'desk', deskSearch: 'scanner' } },
  next: ['first-trade', 'desk', 'walk-away'],
} satisfies Page;
