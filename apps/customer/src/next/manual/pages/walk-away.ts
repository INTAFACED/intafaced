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
    'telegram',
    'connect telegram',
  ],
  answers: [
    {
      title: 'Switch on Alerts on this device',
      says: 'Open the app on the phone and type notifications in Search. On an iPhone, add it to the Home Screen first and open it from there.',
      asked: [
        'how do i get alerts on my phone',
        'how do i turn on notifications',
        'how do i get notifications',
        'how do i get notifications on my phone',
        'can my phone warn me',
      ],
    },
  ],
  about: ['Can I walk away?', 'Am I protected?', 'Urgent notices', 'Price alerts', 'Messages and how they arrive'],
  opens:
    'Ask whether your open trades hold while nobody watches, and get yes, or what to fix first. Your phone can warn you while the app is closed.',
  parts: [
    {
      title: 'Ask before you leave',
      has: [
        'Type `can i walk away` in Search. Home and the phone say it by themselves once you have a trade.',
        {
          facts: [
            ['“If your stop loss is hit…”', 'means that every trade is covered, and what your stops would cost you.'],
            ['“No”', 'names what is missing, and what a very bad day would cost.'],
            ['“I couldn’t read…”', 'means that nobody can say right now. Take it as a no.'],
            ['“… is due today”', 'names a [big date](chart).'],
          ],
        },
      ],
    },
    {
      title: 'Get ready in one press',
      has: [
        'Press **Walk away** beside or under your open trades, or type `walk away`. One review lists waiting orders to cancel and missing [stop losses](stop-loss). Untick what you don’t want. It closes nothing.',
        '**You can go** is said only after your account was read again. Your phone tells you once if a stop loss is gone, a trade opens uncovered, or your stops can lose much more.',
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
            'Once the first message has come, press **I saw it**.',
          ],
        },
        'Or get them in Telegram: in the same place press **Your Telegram chat**, then **Open Telegram**. Our bot tells you of alerts, filled orders and trades in danger. It can’t trade.',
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
        'These come even with other messages off, and each once.',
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
        'Press **Set the alert**. It rings once. With the app closed it reaches only the devices you allowed above. Alerts lists them all.',
        'On the desk it makes a sound too, as loud as you choose under Alerts.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['An alert protects nothing.', 'It never sends an order. Only a stop loss closes a trade.'],
            ['A message can come late,', 'or not at all: a phone can be off or without a network. It doesn’t replace a stop.'],
            ['Each device is asked for itself.', 'Allowing it on the laptop doesn’t reach your phone.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Ask now', desktop: { room: 'desk', deskSearch: 'can i walk away' } },
  next: ['stop-loss', 'leverage', 'close'],
} satisfies Page;
