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
    'undo a trade',
    'voice',
    'microphone',
    'rsi',
    'open interest',
    'watchlist',
  ],
  about: ['Search', 'Scanner and saved scans', 'Watchlist', 'Markets and a coin’s page'],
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
            ['A date', '`fed meeting`, `cpi`, `what’s today`: when it is on your clock, and whose calendar says so.'],
            ['A trade', '`long eth risk 50 stop 3%`'],
            ['A word', '`what is funding` opens its page here.'],
            [
              'A mistake',
              '`undo` takes back a stop loss, a take profit, an open order, an alert, or a withdrawal that hasn’t left. A fill stays.',
            ],
          ],
        },
        'On a laptop you can also say a trade, in English or German, where the browser allows it: press the microphone.',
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
  next: ['chart', 'first-trade', 'desk'],
} satisfies Page;
