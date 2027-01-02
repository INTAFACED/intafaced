import type { Page } from '../kinds.ts';

export default {
  id: 'share-a-card',
  title: 'A card for somebody else',
  part: 'Pay and get paid',
  asked: [
    'share a card',
    'share my card',
    'shared card',
    'card for somebody else',
    'card for two people',
    'family card',
    'team card',
    'card for my partner',
    'card for my child',
    'stop a shared card',
  ],
  about: ['Shared card'],
  opens:
    'Somebody you choose pays shops out of your wallet, up to a limit for any 24 hours. Above that you are asked every time, and one press ends it.',
  parts: [
    {
      title: 'Share one',
      has: [
        {
          steps: [
            'Open **Card** and press **Share a card**, under **More cards**.',
            'Type the @name of the person, what the card is for, and the most for a day.',
            'Press **Continue**, and check that it is the right person.',
            'Press **Share card**. It is ready within a minute, here and with them.',
          ],
        },
        'They need an account here, and in it **Others can find me by it** has to be on, beside their name. Their own wallet can be empty.',
      ],
    },
    {
      title: 'They pay with it',
      has: [
        'They scan the code of a shop that sells with INTAFACED, and choose your card under **Pay with**. A day is any 24 hours, so what they pay counts until the same time tomorrow.',
        'After $50 or 5 payments in all they confirm the next one a second time, as with a card of their own.',
        'If it costs more than what is left, you are asked first. The question stands on Home and in **Card**: hold to pay it, or press **No**. Without an answer within 5 minutes nothing is paid. What you allow this way doesn’t use up the day.',
      ],
    },
    {
      title: 'Who sees what',
      has: [
        {
          ways: [
            ['They see', 'Your name, the limit, what is left, and what they paid with this card.'],
            ['They don’t see', 'Your balance, your trades, or your other cards. The app shows them nothing else of yours.'],
            ['You see', 'Every purchase: the shop, the amount and the time. Press the card in **Card**.'],
          ],
        },
      ],
    },
    {
      title: 'End it',
      has: [
        'Press the card under **Cards you share**, then the button that says Stop and their name. It ends at once, without asking you if you are sure. To change the limit, end it and share a new one. If **Remove permission** stands there after the last one, press it: your wallet signs once.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'Freezing your own card doesn’t stop it.',
              'End the shared one too. If you freeze [the whole account](protected), nobody can pay with it.',
            ],
            ['Money back goes to you.', 'If a shop returns a purchase, it lands in your wallet. They aren’t told.'],
            [
              'It uses your own limit for a day.',
              'The whole daily limit of a shared card counts in [what can leave](what-can-leave) as long as the card is open, also if they buy nothing.',
            ],
            ['20 cards can be open at a time.', 'Single-use cards count too.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Share a card', desktop: { room: 'more', part: 'card/share' }, phone: { room: 'more', part: 'card/share' } },
  next: ['card', 'what-can-leave', 'pay'],
} satisfies Page;
