import { cmp } from '../../base/dec.ts';
import { usd } from '../../base/cents.ts';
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
function walked(): (readonly string[])[] {
  let best = '0';
  return WALK.map(([price, what]) => {
    if (cmp(price, best) > 0) best = price;
    const stop = trailStart({ by: 'percent', away: AWAY }, 'long', best, () => '0.01')!,
      goes = cmp(price, stop) <= 0;
    return [`${what}: ${usd(price)}`, usd(best), goes ? `${usd(stop)}, it sells` : usd(stop)];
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
  answers: [
    {
      title: 'Yes, also with the phone off',
      says: 'The exchange holds your stop loss. If our server holds it instead, the trade says so, and it needs us to be up.',
      asked: [
        'does my stop work when the app is closed',
        'does my stop work with the app closed',
        'is my stop active when my phone is off',
      ],
    },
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
              `Type the price under ${named(stopCap())} on the ticket. If it isn’t there, open **Details** or tick ${named(stopCap())}. The stop goes out with your order.`,
            ],
            ['Open trade, Desk', 'In **Positions**, press the pencil under **SL / TP**.'],
            [
              'Open trade, Home and phone',
              `Open the trade and press **Stop loss**, ${named(stopAction(false))} or ${named(stopAction(true))}.`,
            ],
            [
              'Keyboard, Desk',
              `${key(defaults['Move stop']!)} picks up the stop. [[↑]] [[↓]] move it, with ${key('Shift')} ten steps at a time. ${key('Enter')} opens the review, [[Esc]] puts it back.`,
            ],
            ['Search', '`stop btc 2%`, or a price in place of the percent.'],
          ],
        },
        'Nothing changes until you confirm the review.',
      ],
    },
    {
      title: 'Let it trail',
      has: [
        `On the Desk, tick **Trailing** beside ${named(stopCap())}. On Home and the phone, choose ${named(TRAIL_WAYS[1][1])}, or tick **Trailing stop** in **Pro**.`,
        'In Search, `trail btc 2%` is for a trade you have, and `long btc 1000 with a 2% trailing stop` for a new one.',
      ],
    },
    {
      title: `Example: long at $100, trailing by ${AWAY}%`,
      has: [
        { table: [['Price', 'Highest so far', 'Your stop'], ...walked()] },
        'It never moves back. On a short it follows the lowest price.',
        'A closer stop keeps more of a gain, but an ordinary swing can close you out. Compare it with an ordinary day’s move.',
      ],
    },
    {
      title: 'Move the stop to your entry',
      has: [
        `Press ${key(defaults['Stop to entry with fees']!)}, or type \`stop to entry\`. It goes where the trade ends at about zero, fees included, once the price is past that. ${key('Enter')} opens the review. A trade ahead by its risk offers it.`,
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'The price you get isn’t promised.',
              'When the stop is reached, a market order goes out. In a fast market it can fill at a worse price. If the price jumps too far, some or all of the trade can stay open.',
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
        `Look at **SL / TP** in **Positions**. A price there covers the whole trade, and a trailing stop shows its distance too. ${named(noStopStatus())}, **Late**, **Waiting** and **Unconfirmed** mean that you can’t count on a stop yet.`,
      ],
    },
  ],
  act: { words: 'Set one in Search', desktop: { room: 'desk', deskSearch: 'stop ' } },
  next: ['leverage', 'money'],
} satisfies Page;
