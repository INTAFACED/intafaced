import { liquidationPriceOf } from '@intafaced/venue-contracts';
import { add, div, neg, round, sub } from '../../base/dec.ts';
import { CENT, usd } from '../../base/cents.ts';
import { money } from '../../base/format.ts';
import { dec, str } from '../../../data/decimal.ts';
import type { Page } from '../kinds.ts';

/** A long of $1,000 at $100 in a market that allows 40×, whose own margin alone backs it. The exchange keeps half the margin of its highest leverage. */
const VALUE = '1000',
  PRICE = '100',
  KEEPS = '0.0125';
function liquidatedAt(leverage: string): string | null {
  const at = liquidationPriceOf({
    tiers: [{ maintenanceRate: dec(KEEPS)!, maintenanceDeduction: 0n }],
    size: dec(div(VALUE, PRICE, 'floor'))!,
    cash: dec(add(div(VALUE, leverage, 'floor'), neg(VALUE)))!,
    step: CENT,
  });
  return at ? str(at) : null;
}
const row = (leverage: string): readonly string[] => {
  const at = liquidatedAt(leverage);
  return [
    `${leverage}×`,
    usd(div(VALUE, leverage, 'floor'), { places: 0 }),
    at ? usd(at) : 'None',
    at ? `${money(round(sub(PRICE, at), 1, 'half-up'), { places: 1 })}% lower` : '–',
  ];
};

export default {
  id: 'leverage',
  title: 'Leverage and liquidation',
  part: 'Trade',
  asked: [
    'leverage',
    'liquidation',
    'liquidation price',
    'margin',
    'cross',
    'isolated',
    'cross margin',
    'isolated margin',
    'add margin',
    'liquidated',
    'margin call',
  ],
  answers: [
    {
      title: 'No more than is in your trading account',
      says: 'Isolated risks only the margin of that trade. Cross risks all free money in Trading. Your wallet and savings never stand behind a trade.',
      asked: ['can i lose more than i put in', 'can i lose more than i have', 'can i lose all my money', 'can i go into debt'],
    },
  ],
  about: ['Leverage and margin'],
  opens:
    'Leverage opens a larger position with a small margin. At the liquidation price that margin no longer covers the loss, and the exchange closes the position.',
  parts: [
    {
      title: 'What leverage changes',
      has: [
        'At 5×, $200 of your money carries a $1,000 trade. That $200 is the margin. If the price moves 1%, the trade makes or loses $10 at any leverage: what counts is its size. Higher leverage ties up less money, and brings liquidation closer.',
      ],
    },
    {
      title: 'Example: a $1,000 long at $100',
      has: [
        { table: [['Leverage', 'Margin', 'Liquidation', 'The price is then'], ...['1', '2', '5', '10', '20'].map(row)] },
        'This is with isolated margin, before fees and funding, in a market that allows up to 40×. Your ticket shows the real figure for your order as **Liq.** before you send it.',
      ],
    },
    {
      title: 'Cross or isolated',
      has: [
        {
          facts: [
            ['Isolated:', 'only the margin you gave this trade stands behind it. That is the most the liquidation takes.'],
            [
              'Cross:',
              'all free money in your trading account stands behind it. Liquidation is further away, but one bad trade can use up what your other trades rely on.',
            ],
          ],
        },
        'To switch between them, close the trade first. Some markets allow only isolated.',
      ],
    },
    {
      title: 'Set it',
      has: [
        {
          ways: [
            [
              'Desk',
              'Press the button at the top of the ticket that says **Cross** or **Isolated** and a number. Choose, and it goes with your next order. With a trade open, **Review leverage** changes that trade.',
            ],
            ['Home and phone', 'In the form for a new trade, choose the number under **Leverage**.'],
            ['Search', '`change btc leverage to 3x`'],
          ],
        },
        'Lower leverage on an open trade ties up more of your money, so that money has to be free.',
      ],
    },
    {
      title: 'Keep away from liquidation',
      has: [
        {
          steps: [
            'Set a [stop loss](stop-loss) before it. The ticket refuses one that would come too late.',
            'Trade smaller. That moves it further than anything else.',
            'Add money. An isolated trade takes it as margin: in **Positions**, press the pencil under **Margin**. A cross trade uses whatever you add to your trading account.',
          ],
        },
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['It moves.', 'Funding, fees, more size and losses on your other cross trades all bring it closer.'],
            ['The mark price decides,', 'not the last trade you see on the chart.'],
            ['A short has no ceiling.', 'A price can rise by more than 100%, so a short can be liquidated even at 1×.'],
            ['Taking money out of trading', 'brings the liquidation of your cross trades closer.'],
          ],
        },
      ],
    },
    {
      title: 'See where you stand',
      has: [
        'In **Positions**, **Liquidation** shows the price and how far away it is. ⚠ beside it means that it is near. Or ask Search: `what can hurt me`.',
      ],
    },
  ],
  act: { words: 'Open the ticket', desktop: { room: 'desk' } },
  next: ['stop-loss', 'money'],
} satisfies Page;
