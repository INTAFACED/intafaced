import type { Page } from '../kinds.ts';

export default {
  id: 'volume',
  title: 'Volume on the chart',
  part: 'Find a trade',
  asked: [
    'volume profile',
    'session volume',
    'volume by session',
    'london session',
    'asia session',
    'point of control',
    'value area',
    'anchored vwap',
    'vwap',
  ],
  about: ['VWAP from a candle'],
  opens: 'Two tools show where the trading was done: how much at each price, and the average price paid since a candle you pick.',
  parts: [
    {
      title: 'Volume at each price',
      has: [
        'On a chart, open **Indicators** and choose **Volume profile**: of what is on the screen, of each day, or of Asia, London and New York. On the phone it is **Volume by session**. For a range of your own, take it from **Draw** and pull from the first candle to the last.',
        {
          facts: [
            ['POC', 'the price at which most was traded.'],
            [
              'Sessions',
              'the hours of the stock exchanges: Tokyo 09:00–15:30, London 08:00–16:30, New York 09:30–16:00. By each city’s clock, every day, weekends too. One the candles don’t reach isn’t drawn.',
            ],
            ['VAH and VAL', 'the top and the bottom of the value area, which holds 70% of the volume.'],
            [
              '5m candles',
              'what it is worked out from. The exchange says how much was traded in each candle, not at which price, so each one’s volume is spread evenly from its low to its high. Finer candles come closer, and the finest that reach back far enough are used.',
            ],
          ],
        },
        'Right-click one of its lines, or open its name, for an alert at exactly that price. On the phone, tap the line.',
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
  ],
  act: { words: 'Open the Desk', desktop: { room: 'desk' } },
  next: ['chart', 'read-a-market', 'desk'],
} satisfies Page;
