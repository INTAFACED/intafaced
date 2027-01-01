import type { Page } from '../kinds.ts';

export default {
  id: 'test-an-idea',
  title: 'Backtest an idea, and let it trade',
  part: 'Find a trade',
  asked: [
    'backtest',
    'backtest an idea',
    'backtesting',
    'test an idea',
    'strategy',
    'trading strategy',
    'lab',
    'strategy lab',
    'bot',
    'bots',
    'trading bot',
    'automated trading',
    'algorithmic trading',
    'autopilot',
    'stop everything',
    'what trades by itself',
  ],
  about: ['Test an idea', 'Ideas that trade by themselves'],
  opens:
    'Write a trading idea in your own words and see what it would have made on real past prices, after every cost. If it holds up, you can let it trade by itself.',
  parts: [
    {
      title: 'Test it',
      has: [
        {
          steps: [
            'Type `backtest` in Search and open **Backtest an idea**.',
            'Write the whole rule: the coin, when to buy, when to sell and where to stop. For example `Buy BTC when it falls 5% in a day, sell when it’s up 3%, stop at 4%`. A Pine script from TradingView works too.',
            'Press **Review strategy**. It says back what it understood, and what it filled in for you.',
            'If that is right, press **Run backtest**. If not, press **No, change the words**.',
          ],
        },
        'The first test in a market can wait up to 20 minutes for its prices.',
      ],
    },
    {
      title: 'Is the result worth anything?',
      has: [
        {
          facts: [
            ['Fewer than 30 trades', 'can’t tell skill from luck. 100 are better.'],
            ['**Just holding?**', 'compares it with buying the coin and doing nothing.'],
            ['**With slightly other numbers**', 'shows whether it works only with exactly your figures. Then it was mostly luck.'],
            [
              '**Final check, once**',
              'plays it over the last stretch of days, which was kept back. It works only once: after that you have seen them.',
            ],
          ],
        },
        'The more versions you try, the more likely one looks good by chance. The page counts your tries.',
      ],
    },
    {
      title: 'Let it trade by itself',
      has: [
        {
          steps: [
            'Under the result, press **Let it trade by itself**.',
            'Say four amounts: what it gets, what one trade is worth, and the loss at which it stops, in a day and in all. Nothing is filled in for you.',
            'Read what your limits would have done to its own test.',
            'Press **Let it trade**. Your wallet signs, and nothing trades before the last signature.',
          ],
        },
        'Its money lies in an account of its own, and it can use nothing else. It follows exactly the rule you tested, also with the app closed.',
      ],
    },
    {
      title: 'Stop it',
      has: [
        'Open the idea and press **Stop it**. It closes what it holds and doesn’t start again. To end everything at once, open **Stop what trades by itself** and press **Stop everything**. What goes on all the same is listed there.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['A good test is no promise.', 'The next months can be different from the last ones.'],
            ['A daily limit ends it for good,', 'not only for that day.'],
            ['A limit can be passed.', 'If the price jumps over a stop it can lose more, but never more than the money it got.'],
            ['It looks only when a candle closes,', 'every hour for example. Between two looks only its stop works.'],
            ['It may trade for 90 days at most.', 'You can let it go on two weeks before that.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Test an idea', desktop: { room: 'lab' }, phone: { room: 'lab' } },
  next: ['follow', 'stop-loss', 'fees'],
} satisfies Page;
