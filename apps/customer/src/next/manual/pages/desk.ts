import { defaults } from '../../ui/desk/shortcuts.ts';
import { key, type Page } from '../kinds.ts';

export default {
  id: 'desk',
  title: 'Your desk, layouts and keys',
  part: 'Your desk',
  asked: [
    'desk',
    'desks',
    'layout',
    'layouts',
    'keys',
    'shortcuts',
    'keyboard shortcuts',
    'hotkeys',
    'chart keys',
    'type interval',
    'panels',
    'panel',
    'second screen',
    'second monitor',
    'linked panels',
    'workspace',
  ],
  about: ['Desks and layout', 'Linked panels', 'Desk keys', 'One-click trading', 'Your setup follows you'],
  opens:
    'The Desk is made of panels that you can move, resize, add and take away. You can keep several arrangements under names, and trade from the keyboard.',
  parts: [
    {
      title: 'Start from a ready-made one',
      has: [
        `The names at the top left switch between desks. The small arrow beside them opens all of them. **Trading** has everything for one market, **Chart focus** one large chart, and **Open risk** your positions first.`,
      ],
    },
    {
      title: 'Make it yours',
      has: [
        {
          ways: [
            ['Move', 'Drag a panel by its title.'],
            ['Resize', 'Drag the line between two panels.'],
            ['Add', `Press + at the top, or ${key('Alt+N')}.`],
            ['More', 'The three dots on a panel: **Duplicate**, **Own window** for a second screen, **Close**, **Replace panel**.'],
            ['Keep it', `Press ${key('Alt+S')} and give it a name.`],
            ['Take it back', `${key('Alt+Z')}`],
          ],
        },
        'Changing the layout never touches an order, not even a half-written one. Your desks are there on your other computers too.',
      ],
    },
    {
      title: 'Panels that change together',
      has: [
        'The small number on a panel is its group. Pick a market in one, and every panel with that number follows. Group 1 is the one your order belongs to. To look around without changing the order, give a chart another number.',
      ],
    },
    {
      title: 'Keys',
      has: [
        {
          table: [
            ['Key', 'What it does'],
            [key(defaults['Buy at market']!), 'Long, at the market'],
            [key(defaults['Sell at market']!), 'Short, at the market'],
            [key(defaults['Move stop']!), 'Move the [stop loss](stop-loss)'],
            [key(defaults['Close market']!), '[Close](close) the trade'],
            [key(defaults['Cancel all orders']!), 'Cancel every open order'],
            [key(defaults['Leverage and margin']!), '[Leverage](leverage), and cross or isolated'],
            [key(defaults['Withdraw']!), 'Withdraw'],
            [`${key('1')} to ${key('9')}`, 'Size, 10% to 90%'],
            [key('Alt+1'), 'The first desk, and so on to 9'],
            [key('Alt+Enter'), 'One panel over the whole desk, and back'],
            [key('Mod+/'), 'All keys'],
          ],
        },
        'There you can also change a key, or switch the trading keys off. A key only fills in the ticket or opens a review. While you type in a field, no key does anything else.',
      ],
    },
    {
      title: 'Typing on a chart',
      has: [
        `Press a chart: its frame shows that it has the keyboard. ${key('15')} ${key('Enter')} gives 15-minute candles, ${key('SOL')} ${key('Enter')} opens SOL. Your order hears none of it until ${key('Esc')}.`,
        'For a limit order press the price scale, then type the size.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'After an order nothing opens over your desk.',
              'What it did stands in the line at the foot for a few seconds. A refusal, a part fill, a missing stop or a lost answer stays there until you dismiss it. Press it to read all of it. On the phone it is a row at the foot.',
            ],
            [
              'One-click trading sends without a review.',
              'It is off until you switch it on. You choose the largest order, and whether market orders go too. On the phone it is a hold, for limit orders, switched on in Pro.',
            ],
            [
              'Max slippage is yours to set.',
              'In Desk settings, or on the worst price in the ticket. A tighter limit can leave part of an order unfilled.',
            ],
            ['A narrow window has its own arrangement.', 'Your wide one is still there when you make it wide again.'],
            ['Closed a panel by mistake?', `${key('Alt+Z')} brings it back.`],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open the Desk', desktop: { room: 'desk' } },
  next: ['find', 'first-trade', 'close'],
} satisfies Page;
