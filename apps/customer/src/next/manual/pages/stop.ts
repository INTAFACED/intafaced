import { cmp } from '../../base/dec.ts';
import { money } from '../../base/format.ts';
import { noStopStatus, stopAction, stopCap } from '../../base/stop-words.ts';
import { TRAIL_WAYS, trailStart } from '../../base/trail.ts';
import { defaults } from '../../ui/desk/shortcuts.ts';
import { key, named, type Page } from '../kinds.ts';

/** A long at $100 whose stop follows 2% behind, worked out by the same sum as the picture on the ticket. */
const AWAY = '2',
  WALK = [
    ['100', 'You set it'],
    ['110', 'Rises'],
    ['108.5', 'Slips'],
    ['107.8', 'Falls'],
  ] as const;
const cents = (x: string): string => `$${money(x)}`;
function walked(): (readonly string[])[] {
  let best = '0';
  return WALK.map(([price, what]) => {
    if (cmp(price, best) > 0) best = price;
    const stop = trailStart({ by: 'percent', away: AWAY }, 'long', best, () => '0.01')!,
      goes = cmp(price, stop) <= 0;
    return [`${what}: ${cents(price)}`, cents(best), goes ? `${cents(stop)}, it sells` : cents(stop)];
  });
}

export default {
  id: 'stop-loss',
  title: 'Stop loss and trailing stop',
  part: 'Trade',
  asked: [
    'stop loss',
    'trailing stop',
    'trailing stop loss',
    'stop',
    'sl',
    'trail',
    'stop order',
    'break even',
    'stop to entry',
    'auto-sell',
    'auto-close',
  ],
  about: ['Stop and target', 'Trailing stop', 'Stop to entry with fees'],
  opens:
    'A stop loss closes your trade by itself when the price goes against you as far as you allowed. A trailing stop does the same, and moves along while the price goes your way.',
  parts: [
    {
      title: 'Set a stop loss',
      has: [
        {
          ways: [
            [
              'New order',
              `On the ticket, type the price under ${named(stopCap())}. If that box is missing, tick ${named(stopCap())} first. The stop goes out with your order.`,
            ],
            ['Open trade, desktop', 'In **Positions**, press the pencil under **Stop / target**.'],
            ['Open trade, phone', `Open the trade and tap ${named(stopAction(false))} or ${named(stopAction(true))}.`],
            [
              'Keyboard, desktop',
              `${key(defaults['Move stop']!)} picks up the stop. [[↑]] [[↓]] move it, with ${key('Shift')} ten steps at a time. ${key('Enter')} opens the review, [[Esc]] puts it back.`,
            ],
            ['Search', '`stop btc 58000`'],
          ],
        },
        'Nothing changes until you confirm the review.',
      ],
    },
    {
      title: 'Let it trail',
      has: [
        `On the ticket, tick **Trailing** beside ${named(stopCap())}. On an open trade, choose ${named(TRAIL_WAYS[1][1])}. Set the distance in percent or in dollars.`,
        'In Search, `trail btc 2%` is for a trade you have, and `long btc 1000 with a 2% trailing stop` for a new one.',
      ],
    },
    {
      title: `Example: long at $100, trailing by ${AWAY}%`,
      has: [
        { table: [['Price', 'Highest so far', 'Your stop'], ...walked()] },
        'It never moves back. On a short it follows the lowest price, from above.',
        'A closer stop keeps more of a gain, but an ordinary swing can close you out. Compare the distance with how far the market moves on a usual day.',
      ],
    },
    {
      title: 'Move the stop to your entry',
      has: [
        `Press ${key(defaults['Stop to entry with fees']!)}, or type \`stop to entry\`. The stop goes to the price where the trade comes out at about zero, fees included. The price has to be past that point already.`,
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'The price you get isn’t promised.',
              'When the stop is reached, a market order goes out. In a fast market it can fill at a worse price. If the price jumps past the worst one the order accepts, some or all of the trade can stay open.',
            ],
            ['The mark price sets it off, not the last trade.', 'One odd print on the chart doesn’t.'],
            [
              'Liquidation can come first.',
              'The app refuses a stop behind your [liquidation price](leverage). If your margin changes later and the row says **Late**, move the stop closer.',
            ],
            ['Before a limit order fills, its stop protects nothing,', 'because there is no trade yet.'],
            [
              'You can close the app.',
              'The exchange holds the stop, also one that trails. Where the exchange can’t trail a stop, the app doesn’t offer it.',
            ],
            ['Only trades can trail.', 'A coin you own can have a stop loss at a fixed price.'],
          ],
        },
      ],
    },
    {
      title: 'Check that it stands',
      has: [
        `Look at **Stop / target** in **Positions**. A price there covers the whole trade, and a trailing stop shows its distance too. ${named(noStopStatus())}, **Late**, **Waiting** and **Unconfirmed** all mean that you can’t count on a stop yet.`,
      ],
    },
  ],
  act: { words: 'Set one in Search', desktop: { room: 'desk', deskSearch: 'stop ' }, phone: { room: 'home' } },
  next: ['leverage', 'money'],
} satisfies Page;
