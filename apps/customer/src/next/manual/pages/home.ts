import type { Page } from '../kinds.ts';

export default {
  id: 'home',
  title: 'Home, and what happened while you were away',
  part: 'Start here',
  asked: [
    'home',
    'overview',
    'dashboard',
    'needs you',
    'everything you can do',
    'all features',
    'menu',
    'offline',
    'lost connection',
    'reconnecting',
    'old prices',
    'exposure',
    'net exposure',
    'account value',
    'equity',
  ],
  about: ['Home', 'What happened while away', 'One line', 'Lost connection', 'Everything you can do', 'Trading account', 'Exposure'],
  opens: 'Home adds up everything you have and says what needs you. If nothing does, you can close it.',
  parts: [
    {
      title: 'Before your first order',
      has: [
        'Home opens with two doors. **I’m new** buys a little Bitcoin that sells by itself if the price falls too far. **I trade already** leads to the charts, or copies your positions from Hyperliquid.',
      ],
    },
    {
      title: 'What stands there',
      has: [
        {
          facts: [
            [
              '**Everything you have**',
              'Trading, wallet, savings and coins, each dollar counted once. Open trades count at the price of now.',
            ],
            ['**If every price moves**', 'What you would have if all markets fell or rose together, with your stops and before fees.'],
            ['**Needs you**', 'A trade without a stop loss, for example. It comes with the button that settles it.'],
            ['**Upcoming**', 'Your stops and targets, how far away they are, and what each would do to your money.'],
            ['**Everything you can do**', 'Every room of the app in one list.'],
          ],
        },
      ],
    },
    {
      title: 'You were away',
      has: [
        'After a while without you, Home lists what changed **Since you left**: what filled, what closed, and what it made or cost. On the Desk a line says the same. If something couldn’t be read, it says so.',
      ],
    },
    {
      title: 'What you have open, added up',
      has: [
        'On the Desk, the **Trading** panel shows what the account is worth, what is free and what your trades hold back. For all trades together, add the **Exposure** panel: which way you lean, and what you lose if every stop fills.',
      ],
    },
    {
      title: 'The connection is gone',
      has: [
        'The app says **Offline** and from which minute the prices are. They come back by themselves. Your [stop loss](stop-loss) waits at the exchange and doesn’t need your connection.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['No total?', 'If one place can’t be read, we say that instead of showing you too little.'],
            ['Something you put off comes back.', 'A trade without a stop loss is named again when it gets close to liquidation.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open Home', desktop: { room: 'home' } },
  next: ['walk-away', 'money', 'ask'],
} satisfies Page;
