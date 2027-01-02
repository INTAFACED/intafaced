import { usd } from '../../base/cents.ts';
import { add, mul } from '../../base/dec.ts';
import type { Page } from '../kinds.ts';

/** What one trade costs at a rate that is only an example: the real one is the exchange's and the person's own, and the app reads it live. */
export const FEE = '0.0007';
const SIZE = '1000',
  FUNDING = '0.0001',
  HOURS = '24',
  size = usd(SIZE, { places: 0 }),
  once = mul(SIZE, FEE, 'ceil'),
  hour = mul(SIZE, FUNDING, 'ceil'),
  day = mul(hour, HOURS, 'ceil'),
  percent = (rate: string): string => `${mul(rate, '100', 'ceil')}%`;

export default {
  id: 'fees',
  title: 'Fees and funding',
  part: 'Trade',
  asked: ['fee', 'funding', 'funding rate', 'commission', 'slippage', 'spread', 'maker', 'taker', 'maker fee', 'taker fee'],
  about: ['Fees', 'History and funding paid', 'Activity and results', 'Referral at the exchange'],
  opens:
    'A fee is taken each time an order fills, so once when you open and once when you close. Funding is a payment between longs and shorts every hour while a trade stands.',
  parts: [
    {
      title: `Example: a ${size} trade, open for one day`,
      has: [
        {
          table: [
            ['What', 'Worked out', 'You pay'],
            ['Open', `${percent(FEE)} of ${size}`, usd(once)],
            ['Close', `${percent(FEE)} of ${size}`, usd(once)],
            ['Funding', `${percent(FUNDING)} of ${size}, ${HOURS} times`, usd(day)],
            ['Together', '', usd(add(once, once, day))],
          ],
        },
        'These rates are only an example. Yours depend on the market and on how much you trade, and funding changes every hour.',
      ],
    },
    {
      title: 'The fee',
      has: [
        {
          facts: [
            [
              'It is taken from the size of the trade,',
              'not from your margin. At 10× [leverage](leverage), the fee is ten times as large a share of your own money.',
            ],
            [
              'An order that waits costs less.',
              'A [limit order](order-types) that waits for its price has a lower rate than one that fills at once.',
            ],
            ['It holds two parts:', 'the exchange’s fee and ours. A review shows them as one figure, the page Fees shows each.'],
            [
              'A referral lowers the exchange’s part.',
              'Once you have money to trade with, Money asks whether we may be named as yours. Your wallet signs the yes, and it can’t be changed later.',
            ],
          ],
        },
      ],
    },
    {
      title: 'Funding',
      has: [
        {
          facts: [
            ['Above zero,', 'longs pay shorts. Below zero, shorts pay longs. So you can also receive it.'],
            ['Where you see it:', 'under **Funding** at the top of the Desk, with the minutes until the next payment.'],
            ['It uses up margin.', 'If you pay it for weeks, your liquidation price comes closer.'],
          ],
        },
      ],
    },
    {
      title: 'See what you pay',
      has: [
        {
          ways: [
            ['Before', 'The review of every order shows its fee.'],
            [
              'Your rates',
              'On a laptop, open Money and look at **Trading fees**: **Taker** for orders that fill at once, **Maker** for orders that wait.',
            ],
            ['Every fee', 'Type `fees` in Search: trading, your own wallet, trading groups and moving money, on one page.'],
            ['So far', 'Type `what did i pay in fees`. On the Desk, **History** has the fee of every fill, and **Funding** every payment.'],
          ],
        },
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'There is a cost that isn’t a fee.',
              'A market order can fill at a slightly worse price than the last one. This is slippage, and it grows with the size of the order.',
            ],
            ['Many small trades add up.', 'Ten trades in and out cost twenty fees.'],
            ['Taking money out can cost a fee too.', 'You see it before you confirm.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Show what I paid', desktop: { room: 'activity' }, phone: { room: 'activity' } },
  next: ['order-types', 'leverage', 'money'],
} satisfies Page;
