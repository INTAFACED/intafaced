import type { Page } from '../kinds.ts';

export default {
  id: 'walk-away',
  title: 'Can I walk away? And alerts on your phone',
  part: 'Stay safe',
  asked: [
    'walk away',
    'walking away',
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
        'Type `can i walk away` in Search. Home shows the same answer by itself once you have a trade.',
        {
          facts: [
            ['Yes', 'is said only when every stop and every danger was read. It also tells you what you lose if your stops are hit.'],
            [
              'Not yet',
              'names what is missing, such as a trade without a [stop loss](stop-loss), and offers the fix. You still see a review.',
            ],
            ['Can’t tell', 'means that something couldn’t be read. Take it as a no.'],
          ],
        },
        'Yes is about protection. It doesn’t say that the price will go your way.',
      ],
    },
    {
      title: 'Let your phone warn you',
      has: [
        {
          steps: [
            'Open the app on your phone and sign in. On an iPhone, press Share and **Add to Home Screen** first, and open it from there.',
            'In Search, type `notifications`.',
            'Press **Tell me here**, and allow it when the phone asks.',
            'A first message arrives. Press **I saw it**.',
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
            ['A trade isn’t covered:', 'it has no stop loss, the stop covers only a part, or it comes after the liquidation.'],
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
        'Press **Set the alert**. It rings once, also with the app closed. All of them stand under Alerts, where you can take one off.',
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
