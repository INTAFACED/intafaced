import type { Page } from '../kinds.ts';

export default {
  id: 'own-limits',
  title: 'Limits you set for yourself',
  part: 'Stay safe',
  asked: [
    'day limit',
    'daily loss limit',
    'loss limit',
    'held back',
    'risk limit',
    'limits',
    'own rules',
    'pause',
    'done for today',
    'stop trading',
    'overtrading',
    'cool down',
    'safe money',
    'keep money separate',
    'pots',
    'checklist',
    'pre-trade checklist',
    'my morning',
    'morning',
    'morning routine',
  ],
  answers: [
    {
      title: 'Keep it separate under Safe money',
      says: 'In Money, type an amount under **Safe money** and press **Keep separate**. **+ Add pot** gives a part of it a name, such as rent. Each order then warns you before it touches that money. It moves nothing.',
      asked: [
        'how do i put money aside for rent',
        'how do i put money aside',
        'how do i set money aside',
        'how do i set aside money for rent',
        'how do i save for a holiday',
        'where do i put my rent money',
      ],
    },
  ],
  about: ['Own rules', 'Checklist before a trade', 'Held back by your limit', 'Safe money', 'Your morning'],
  opens:
    'Decide on a calm day how much a bad day may cost. Once you have lost that much, no new trade opens until the next day, and you can always close.',
  parts: [
    {
      title: 'How much a day may lose',
      has: [
        {
          steps: ['Type `day limit 100` in Search.', 'The review shows what you lost today and what is left. Confirm it.'],
        },
        'The foot of the Desk then shows how much is left. Open trades, fees and funding count too. Our service keeps the limit, so it holds on your phone and in every window.',
        'A lower limit counts at once. A higher one, or none, counts 24 hours later: `day limit 200`, `day limit off`.',
        'When the limit alone kept an order from going out and the price then went against that order, Home says by how much.',
      ],
    },
    {
      title: 'A pause',
      has: [
        'Type `done 1h`. No new trade opens for an hour. You can choose up to 24 hours, and you can’t make it shorter afterwards. Trades that are open stay, with their stops.',
      ],
    },
    {
      title: 'A checklist before each trade',
      has: [
        {
          steps: [
            'Type `checklist` in Search and write what you want to have looked at, up to 8 lines.',
            'Each order that adds risk then shows them in its review, to tick.',
          ],
        },
        'Switch on **Hold the order until all are ticked**, and the order waits for you. A close, a stop loss or a cancel never does.',
      ],
    },
    {
      title: 'Money that trading shouldn’t touch',
      has: [
        'In Money, find **Safe money**, type an amount and press **Keep separate**. From then on, each order tells you when it would leave too little.',
        'Under it, **+ Add pot** names a part of it: tax, rent, a holiday. It moves no money.',
        'Only money outside Trading is safe, because what is in Trading can be lost. **Move** takes it to your wallet.',
      ],
    },
    {
      title: 'Your whole morning in one line',
      has: [
        'Type `set up my morning` and say it in one sentence: “ETH and SOL, risk 1% stop 2%, no trades before 9”. You see each part before you set it: charts, watchlist, size, alerts and the pause. No order is sent.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'A loss can go past your limit.',
              'It stops new trades and closes none that you opened yourself, so an open one can lose more. Give each a [stop loss](stop-loss).',
            ],
            [
              'Ideas and copied traders end.',
              'At the limit, each that trades for you closes what it holds and stops for good. You start it anew yourself.',
            ],
            ['Orders that wait may stay.', 'The review says whether we may cancel them for you. If not, cancel them yourself.'],
            ['It holds here only.', 'If you trade the same account on the exchange’s own page, nothing stops you there.'],
            ['Safe money warns, and doesn’t block.', 'You can still confirm the order.'],
          ],
        },
      ],
    },
  ],
  next: ['stop-loss', 'walk-away', 'protected'],
} satisfies Page;
