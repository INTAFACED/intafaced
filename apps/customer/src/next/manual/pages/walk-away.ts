import type { Page } from '../kinds.ts';

export default {
  id: 'walk-away',
  title: 'Can I walk away? And alerts on your phone',
  part: 'Stay safe',
  asked: [
    'walk away',
    'walking away',
    "i'm leaving",
    'leave',
    'overnight',
    'alert',
    'alerts',
    'price alert',
    'price alerts',
    'notification',
    'notifications',
    'push notifications',
    'messages on my phone',
  ],
  about: ['Can I walk away?', 'Am I protected?', 'Urgent notices', 'Price alerts', 'Messages and how they arrive'],
  opens:
    'Ask whether your open trades hold while nobody watches, and get yes, or what to fix first. Your phone can tell you when something goes wrong while the app is closed.',
  parts: [
    {
      title: 'Ask before you leave',
      has: [
        'Type `can i walk away` in Search. Home and the phone say the same by themselves once you have a trade.',
        {
          facts: [
            [
              '“If your stop loss is hit…”',
              'means that every trade is covered. It says what your stops would cost you, and is said only when all of them were read.',
            ],
            [
              '“No”',
              'names what is missing, such as a trade without a [stop loss](stop-loss), and what a very bad day would cost. One button sets it right, after a review.',
            ],
            ['“I couldn’t read…”', 'means that nobody can say right now. Take it as a no.'],
            ['“… is due today”', 'names a [big date](chart).'],
          ],
        },
        'For any other Hyperliquid address, type `can i sleep`.',
        'No answer says that the price will go your way.',
      ],
    },
    {
      title: 'Get ready in one press',
      has: [
        {
          ways: [
            ['Desk', 'In **Positions**, press **Walk away**.'],
            ['Home and phone', 'Press **Walk away** under your open trades.'],
            ['Search', '`walk away`'],
          ],
        },
        'One review lists the orders it would cancel because they could open a trade, and the [stop loss](stop-loss) for each trade that lacks one. Take out any line with its tick. It closes nothing.',
        'Then your trades, stops and orders are read from the exchange again. **You can go** comes with what your stops would cost and what you can spend. If something is still missing, it is named.',
      ],
    },
    {
      title: 'Let your phone warn you',
      has: [
        {
          steps: [
            'Open the app on your phone and sign in. On an iPhone, press Share and **Add to Home Screen** first, and open it from there.',
            'In Search, type `notifications`.',
            'Switch on **Alerts on this device**, and press Allow when the phone asks.',
            'After your first trade or alert the app may ask you by itself: press **Yes, tell me**. Once the first message has come, press **I saw it**.',
          ],
        },
      ],
    },
    {
      title: 'What you are told with the app closed',
      has: [
        {
          facts: [
            ['Liquidation is near:', 'less than 10% away, and again below 5% and 2%.'],
            [
              'A trade isn’t covered:',
              'the stop covers only a part, it doesn’t clear the liquidation (past it, or within 0.1% of it), or there is none and a bad day could liquidate the trade.',
            ],
            [
              'You get no warning about a trade without a stop',
              'while even the market’s worst day of the past year wouldn’t liquidate it.',
            ],
            ['We can’t see your trades:', 'we couldn’t look for a while.'],
          ],
        },
        'These come even if you switch other messages off. Each is sent once, not over and over.',
      ],
    },
    {
      title: 'Set an alert yourself',
      has: [
        {
          ways: [
            ['A price', '`alert btc 65000`'],
            ['An indicator', '`alert btc rsi above 70`. It is checked each time a candle closes.'],
          ],
        },
        'Press **Set the alert**. It rings once. With the app closed it reaches only the devices you allowed above. All of them stand under Alerts, where you can take one off.',
        'On the desk it makes a sound too, also in a tab behind others. How loud, or silent, you choose under Alerts. After a reload the browser keeps it quiet until you click the page once.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['An alert protects nothing.', 'It never sends an order. Only a stop loss closes a trade.'],
            [
              'A message can come late,',
              'or not at all: a phone can be off, silent or without a network. Don’t rely on it in place of a stop.',
            ],
            ['Each device is asked for itself.', 'Allowing it on the laptop doesn’t reach your phone.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Ask now', desktop: { room: 'desk', deskSearch: 'can i walk away' } },
  next: ['stop-loss', 'leverage', 'close'],
} satisfies Page;
