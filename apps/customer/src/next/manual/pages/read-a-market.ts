import type { Page } from '../kinds.ts';

export default {
  id: 'read-a-market',
  title: 'Read a market: order book, trades and depth',
  part: 'Find a trade',
  asked: [
    'order book',
    'orderbook',
    'book',
    'bid',
    'trades',
    'tape',
    'time and sales',
    'depth',
    'trade flow',
    'order flow',
    'large trades',
    'volume by price',
    'mark price',
    'index price',
    'market bar',
    'technicals',
    'atr',
    'hourly volume',
    'performance',
    'indicator sets',
    'save my indicators',
  ],
  about: [
    'Order book and trades',
    'Market bar',
    'Depth, flow and large trades',
    'Technicals, hourly volume and performance',
    'Indicator sets',
  ],
  opens: 'The order book shows who waits to buy and to sell, and at which price. Around it the Desk has panels for what just traded.',
  parts: [
    {
      title: 'The order book',
      has: [
        'Red prices above are asks, people who want to sell. Green ones below are bids, people who want to buy. The gap between them is the spread. **Total** adds up the sizes from the middle outwards.',
        'Press a price, and it stands in your order as the limit. Nothing is sent. The **Trades** tab beside it shows what just traded.',
      ],
    },
    {
      title: 'The bar above',
      has: [
        {
          facts: [
            ['**Mark**', 'The price your profit, your loss and your liquidation are worked out from.'],
            ['**Index**', 'The price of the coin itself, from several places.'],
            ['**Funding**', 'What longs pay shorts every hour. With a minus in front, shorts pay longs.'],
            ['**Open interest**', 'How much is open in this market, by everybody together.'],
          ],
        },
      ],
    },
    {
      title: 'More panels',
      has: [
        'Press + at the top of the Desk, or the three dots on a panel and **Replace panel**.',
        {
          table: [
            ['Panel', 'What it shows'],
            ['**Depth**', 'Where size waits, and on which side there is more'],
            ['**Trade flow**', 'Who presses, buyers or sellers, and the price meanwhile'],
            ['**Large trades**', 'The biggest trades of the last minutes'],
            ['**Volume by price**', 'At which prices most was traded just now'],
            ['**Technicals**', 'RSI, ATR and averages, for three intervals side by side'],
            ['**Hourly volume**', 'Whether this hour is busy'],
            ['**Performance**', 'This market against others, over the same hours'],
          ],
        },
      ],
    },
    {
      title: 'Keep your indicators',
      has: [
        'Put them on one chart. Open **Indicators** again, type a name such as “breakout” under the search field, and press **Save**. On another chart one press puts the set there, and **All** puts it on every chart of this desk.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['An order in the book can vanish.', 'People cancel. A big one is no promise that the price stops there.'],
            ['These panels begin when you open them.', 'Trade flow, large trades and volume by price look back five minutes at most.'],
            ['Technicals are behind the price.', 'Only candles that are finished count.'],
            ['On the phone', 'the book stands beside the order in [Pro](phone). The other panels are only on the Desk.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open the Desk', desktop: { room: 'desk' } },
  next: ['chart', 'find', 'order-types'],
} satisfies Page;
