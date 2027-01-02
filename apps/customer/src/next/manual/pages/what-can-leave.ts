import type { Page } from '../kinds.ts';

export default {
  id: 'what-can-leave',
  title: 'Limit what can leave, or stop payments',
  part: 'Stay safe',
  asked: [
    'what can leave',
    'payment limit',
    'spending limit',
    'daily payment limit',
    'stop payments',
    'stop new payments',
    'block payments',
    'pending payments',
  ],
  about: ['What can leave'],
  opens: 'A day has a limit for what you pay, and one press stops new payments. Both hold for you as well as for somebody who got in.',
  parts: [
    {
      title: 'A limit for a day',
      has: [
        'Open **What can leave** and choose an amount under **In one day**. It counts what goes by card, by bank, to people, to sellers, by link, and to an address from the wallet we made for you.',
        'It counts the last 24 hours, not the day on the calendar. Everybody starts at $1,000 and can go up to $5,000.',
        'A lower limit holds at once. A higher one counts 24 hours after you ask, or a day later if a device or an address of yours was removed shortly before or after. We tell you at once, and one press stops it. If nothing reaches you at once, the 24 hours begin when it does.',
      ],
    },
    {
      title: 'Stop now',
      has: [
        'Press **Stop now** under **Stop new payments**. Until you press **Let payments go again**, nobody can send or swap money from your wallet in this app, or take its key.',
        'Above it stands what can still go. A payment you signed before is one of them: it can still arrive.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'Your card and your trades go on.',
              'The stop is for payments. To stop those too, press **Freeze everything** under [your account](sign-in).',
            ],
            ['Other coins aren’t counted yet.', 'Nor is what a wallet you brought yourself sends to an address.'],
            [
              'Your key works without us.',
              'Whoever has your wallet’s key can use it in another app. Against that there is [protected money](protected).',
            ],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open What can leave', desktop: { room: 'more', part: 'limits' }, phone: { room: 'more', part: 'limits' } },
  next: ['protected', 'sign-in', 'own-limits'],
} satisfies Page;
