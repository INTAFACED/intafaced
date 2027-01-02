import type { Page } from '../kinds.ts';

export default {
  id: 'try-it',
  title: 'Try things without real money, and look at a real account',
  part: 'Start here',
  asked: [
    'is this real money',
    'real money',
    'demo',
    'demo account',
    'paper trading',
    'simulated funds',
    'more dollars',
    'get more dollars',
    'start over',
    'begin again',
    'reset my account',
    'public account',
    'look at an account',
    'import my account',
    'my real trades',
    'real trades',
    'tour',
    'show me around',
  ],
  about: [
    'More dollars or a fresh start',
    'Look at a public account',
    'Your real trades',
    'First visit',
    'Welcome tour',
    'Live prices and practice exchange',
  ],
  opens:
    'The dollars in your account come from us and aren’t real. The prices are, so a trade here does what it would have done in the market.',
  parts: [
    {
      title: 'Look around first',
      has: [
        'Charts, prices and the order book are open to everybody. To trade you sign in. **Show me around**, under your account, plays the tour again: five short pages, and nothing in it can send an order.',
      ],
    },
    {
      title: 'More dollars, or from the beginning',
      has: [
        'Open your account and press **Get more**.',
        {
          ways: [
            ['**Add**', 'More dollars, and your trades stay. They count as money added, not as profit.'],
            [
              '**Begin again**',
              'An empty account with new dollars. Close your trades and cancel your orders first. The old account is put aside with its history, and **Bring back** opens it again.',
            ],
          ],
        },
      ],
    },
    {
      title: 'See anybody’s account',
      has: [
        'On Home press **View a public account**, or paste a Hyperliquid address. You see its positions, its orders and what could hurt it. **Leave** brings you back to yours.',
        'Looking can’t send anything, and it doesn’t touch your own account.',
      ],
    },
    {
      title: 'What your real trades made',
      has: [
        'Already trading on Hyperliquid? Type `my real trades` in Search, paste your public address and press **Show my trades**. You see what made you money and what lost it, after fees and funding. **Forget it** removes the address again.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['Never paste a key.', 'The public address is enough. It begins with 0x and can’t move money.'],
            ['These dollars can’t leave.', 'You can move them between your places here, but they aren’t worth anything outside.'],
            ['A real order can do worse.', 'Here your order meets real prices, but it doesn’t move the market. A large one would.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open Home', desktop: { room: 'home' } },
  next: ['first-trade', 'results', 'follow'],
} satisfies Page;
