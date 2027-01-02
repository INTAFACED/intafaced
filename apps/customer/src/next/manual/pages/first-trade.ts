import { usd } from '../../base/cents.ts';
import { add, div, mul, sub } from '../../base/dec.ts';
import { firstQuestion, LEAST } from '../../base/first-order.ts';
import { LOSS_QUESTION } from '../../base/loss.ts';
import { stopCap } from '../../base/stop-words.ts';
import { sizeFromRisk } from '../../../features/trade/screen/futures/risk-strip.ts';
import { key, named, type Page } from '../kinds.ts';
import { FEE } from './fees.ts';

/** What somebody can lose at most. At the market the app counts with the worst fill it allows, and with the fee both ways. */
const RISK = '20',
  risks = usd(RISK, { places: 0 }),
  WORSE = '0.5',
  PRICE = '100',
  bps = mul(FEE, '10000', 'ceil');
/** The size that the app itself makes of that loss, for a long at $100. Our part is in the fee. */
function atMarket(away: string): string {
  const sized = sizeFromRisk({
    risk: RISK,
    entry: add(PRICE, WORSE),
    stop: sub(PRICE, away),
    mark: PRICE,
    lot: '0.0001',
    side: 'buy',
    fees: { venueInBps: bps, venueOutBps: bps, builderBps: '0' },
    minNotional: null,
  });
  if (!sized.ok) throw new Error(`The example has no size: ${sized.reason}`);
  return usd(mul(sized.size, PRICE, 'floor'), { places: 0 });
}
/** For each distance of the stop: the largest trade before fees, and the one that is left. */
const row = (away: string): readonly string[] => [
  `${away}%`,
  `up to ${usd(div(RISK, div(away, '100', 'floor'), 'floor'), { places: 0 })}`,
  `about ${atMarket(away)}`,
];

export default {
  id: 'first-trade',
  title: 'Your first trade',
  part: 'Start here',
  asked: [
    'first trade',
    'first order',
    'first buy',
    'how much to buy',
    'how much to short',
    'which amount do you mean',
    '1.000 or 1,000',
    'trade',
    'trading',
    'start',
    'long',
    'short',
    'long and short',
    'going short',
    'position',
    'perp',
    'futures',
  ],
  answers: [
    {
      title: 'Start with one small trade',
      says: 'Open a market, press **Long** or **Short**, choose $100 and read the review. Nothing is sent before you confirm it.',
      asked: [
        'how do i start',
        'where do i start',
        'what do i do first',
        'how do i trade',
        'how do i make a trade',
        'how do i place an order',
      ],
    },
    {
      title: 'You start slightly in the minus',
      says: 'The fee is taken when a trade opens. A market order can also fill a little worse than the last price.',
      asked: [
        'why am i down right after i bought',
        'why am i down after buying',
        'why is my trade red already',
        'why does my trade start negative',
        'why am i losing already',
      ],
    },
    {
      title: 'No. You trade its price',
      says: 'A long or a short follows the price and owns nothing. To own a coin, open it and press **Buy**.',
      asked: ['do i own the coin', 'do i own the bitcoin', 'do i really own bitcoin'],
    },
    {
      title: 'You trade its price, not the share',
      says: 'Type the company in Search, such as Tesla, and press **Long** or **Short**. You own no share and get no dividend.',
      asked: [
        'how do i buy stocks',
        'can i buy stocks',
        'how do i buy a stock',
        'how do i buy shares',
        'how do i trade stocks',
        'are there stocks here',
      ],
    },
  ],
  about: ['First order', 'Order ticket', 'The one review', 'Positions'],
  opens:
    'A long makes money when the price rises, and a short when it falls. Your first order asks how much to buy or short: that is the size of the trade, not what you can lose.',
  parts: [
    {
      title: 'Place your first order',
      has: [
        {
          steps: [
            'On the Desk, press **Buy / Long** or **Sell / Short**. On Home or the phone, open a market and press **Long** or **Short**.',
            `Under ${named(firstQuestion('long'))} or ${named(firstQuestion('short'))}, press ${named(LEAST)} or type the dollars.`,
            'Read the sentence below: what the order buys or sells, and about what you lose at the stop loss. Press the price in it to move the stop.',
            'Press **Review** and check the size and the loss once more.',
            `On the Desk press ${key('Enter')} to send it, or [[Esc]] to go back. On Home and the phone, hold the button. Nothing is sent before that.`,
          ],
        },
      ],
    },
    {
      title: 'If it asks which amount you mean',
      has: [
        '1.000 dollars can be one or a thousand, so the form asks **Which amount do you mean?** Press $1 or $1,000. 1,000 is always a thousand dollars.',
      ],
    },
    {
      title: 'Details, and coins instead of dollars',
      has: [
        '**Details** holds the rest, such as a take profit. A first order needs none of it.',
        'For a size in coins, press **Dollars** beside the amount on the Desk, or **Details** and then the $ on the phone.',
      ],
    },
    {
      title: 'Start from what you can lose',
      has: [
        {
          ways: [
            [
              'On the Desk',
              `Press the unit beside the amount and choose **Loss**. The field is now called ${named(LOSS_QUESTION)}: type the dollars you can lose, and the app works out the size.`,
            ],
            ['On the phone', 'Press **Details**, then **Loss**.'],
            ['In Search', `Type \`long btc risk ${RISK} stop 2%\`.`],
          ],
        },
        'Desk and phone keep **Loss** for your next order: look at the unit before you type.',
      ],
    },
    {
      title: `Example: you can lose ${risks}`,
      has: [
        { table: [['Stop away by', 'Size before fees', 'Size at the market'], ...['1', '2', '5'].map(row)] },
        `A stop further away means a smaller trade. The last column allows for two fees of ${mul(FEE, '100', 'ceil')}% and a fill ${WORSE}% worse.`,
      ],
    },
    {
      title: 'Once it is open',
      has: [
        {
          facts: [
            ['Where it stands:', 'in **Positions** on the Desk, and on Home and the phone under your money.'],
            ['Unrealized PnL', 'is what it has made or lost so far, before fees.'],
            ['The stop loss', 'stays at the exchange, so you can close the app. [Check it](walk-away) before you leave.'],
            ['To get out,', 'press **Close**. [Half or all of it](close) is up to you.'],
          ],
        },
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['You can lose more than the form says.', 'A [stop loss](stop-loss) can fill at a worse price when the market moves fast.'],
            ['You start slightly in the minus.', 'The [fee](fees) is taken when the trade opens, and again when it closes.'],
            ['You don’t own the coin.', 'A long or a short follows its price. To own one, type `buy $50 of btc` in Search on Home.'],
            ['A trade can cost money while it stands.', 'That is funding, paid every hour.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open the ticket', desktop: { room: 'desk' } },
  next: ['stop-loss', 'order-types', 'leverage'],
} satisfies Page;
