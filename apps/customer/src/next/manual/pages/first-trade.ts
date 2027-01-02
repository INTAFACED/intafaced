import { usd } from '../../base/cents.ts';
import { div } from '../../base/dec.ts';
import { stopCap } from '../../base/stop-words.ts';
import { key, named, type Page } from '../kinds.ts';

/** What somebody can lose at most, and the largest trade that leaves for each distance of the stop, before fees. */
const RISK = '20',
  risks = usd(RISK, { places: 0 }),
  row = (away: string): readonly string[] => [
    `${away}%`,
    `up to ${usd(div(RISK, div(away, '100', 'floor'), 'floor'), { places: 0 })}`,
    risks,
  ];

export default {
  id: 'first-trade',
  title: 'Your first trade',
  part: 'Start here',
  asked: ['first trade', 'trade', 'trading', 'start', 'long', 'short', 'long and short', 'going short', 'position', 'perp', 'futures'],
  about: ['Order ticket', 'The one review', 'Positions'],
  opens:
    'A long makes money when the price rises, and a short when it falls. Before you send one, you choose what you can lose, and the app works out the size.',
  parts: [
    {
      title: 'Place it on the Desk',
      has: [
        {
          steps: [
            'Pick a market in **Watchlist**, for example BTC.',
            'On the ticket, press **Buy / Long** or **Sell / Short**, and choose **Market**.',
            `Under **Risk**, type the dollars you can lose, for example ${RISK}.`,
            `Look at ${named(stopCap())}. The price there closes the trade if you are wrong. Change it if you like.`,
            `Press the **Review** button. It shows the size, the price you can expect, the fee, and the loss at your stop.`,
            `Press ${key('Enter')} to send it, or [[Esc]] to go back. Nothing is sent before that.`,
          ],
        },
      ],
    },
    {
      title: 'Or type it in Search',
      has: [
        `Press ${key('Mod+K')}, or the magnifier on the phone, and type \`long btc risk ${RISK} stop 2%\`. You get the same review. On Home and the phone you hold the button to send it.`,
      ],
    },
    {
      title: `Example: you can lose ${risks}`,
      has: [
        { table: [['Your stop is away by', 'Size of the trade', 'Loss at the stop'], ...['1', '2', '5'].map(row)] },
        'A stop further away means a smaller trade, for the same loss. The app goes a little below these sizes, because it counts in the fees and a worse price on the way in and out.',
      ],
    },
    {
      title: 'Once it is open',
      has: [
        {
          facts: [
            ['Where it stands:', 'in **Positions** on the Desk, and on Home and the phone under your money.'],
            ['Unrealized PnL', 'is what it has made or lost so far, before fees. It counts for good only once you close.'],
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
            ['You can lose more than you typed.', 'A [stop loss](stop-loss) can fill at a worse price when the market moves fast.'],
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
