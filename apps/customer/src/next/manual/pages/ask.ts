import type { Page } from '../kinds.ts';

export default {
  id: 'ask',
  title: 'Ask about your own account',
  part: 'Find a trade',
  asked: [
    'ask',
    'ask a question',
    'questions',
    'why am i down',
    'what can hurt me',
    'risk',
    'worst case',
    'what if',
    'compare',
    'compare markets',
    'can i afford this',
    'afford',
    'own words',
    'own word',
    'macro',
    'saved command',
    'feedback',
    'report a problem',
    'bug',
  ],
  about: [
    'Questions about the account',
    'What can hurt me?',
    'Can I afford this?',
    'What an order does to the rest',
    'Compare markets',
    'Own words',
    'That was weird',
  ],
  opens:
    'Type a question in Search and get an answer from your own account, with the same figures as the rest of the app. If something can’t be read, it says so.',
  parts: [
    {
      title: 'What you can ask',
      has: [
        {
          table: [
            ['Type', 'You get'],
            ['`why am I down`', 'Which trades, coins and fees moved your money today'],
            ['`what can hurt me`', 'Your dangers, worst first, and what each could cost'],
            ['`what if btc falls 10%`', 'What each open trade would lose, with your stops'],
            ['`how far to liquidation`', 'The trade that is nearest to it'],
            ['`fees this month`', 'What you paid'],
            ['`compare btc eth`', 'Two to four markets over the same time'],
          ],
        },
        'We don’t say what to buy or sell.',
      ],
    },
    {
      title: 'Before you confirm an order',
      has: [
        'The review adds the new trade to everything you have open: what you could lose at all stops together, and whether your [safe money](own-limits) and your next bills are still covered. If a trade has no stop, it says that the total isn’t known.',
      ],
    },
    {
      title: 'A word of your own',
      has: [
        {
          steps: [
            'On the Desk, type a trade in Search, such as `long btc $500 stop 1% target 2%`.',
            'Press Ctrl and S, and give it a word, such as “scalp”.',
            'From then on, type `scalp eth 500`.',
          ],
        },
        'Market and size can change each time. The word opens the same review as always. It never sends by itself.',
      ],
    },
    {
      title: 'Tell us that something is wrong',
      has: [
        'Type `this is weird` and what it was, or `bug:` and what happened. It reaches us, and it never becomes an order. Never write a password or a key.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['“What if” is a sum, not a forecast.', 'It counts each stop at its own price. In a fast fall a stop can fill at a worse one.'],
            ['A question can look like an order.', 'Words such as “sell” fill in a trade. Nothing is sent before you confirm it.'],
          ],
        },
      ],
    },
  ],
  next: ['find', 'results', 'own-limits'],
} satisfies Page;
