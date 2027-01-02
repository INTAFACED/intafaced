import type { Page } from '../kinds.ts';

export default {
  id: 'settings',
  title: 'Settings: size, language, sound and slippage',
  part: 'Your desk',
  asked: [
    'settings',
    'preferences',
    'colours',
    'colors',
    'theme',
    'dark mode',
    'light mode',
    'font size',
    'text size',
    'language',
    'spanish',
    'español',
    'idioma',
    'sounds',
    'alert sound',
    'hide amounts',
    'hide my balance',
    'max slippage',
  ],
  answers: [
    {
      title: 'Language stands under your account',
      says: 'Choose English or Spanish there.',
      asked: ['how do i change the language', 'how do i change language', 'can i use it in spanish'],
    },
  ],
  about: ['Settings and colours', 'The app in Spanish'],
  opens: 'Settings for the Desk stand behind the sliders at its top right. Everything else stands under your account.',
  parts: [
    {
      title: 'On the Desk',
      has: [
        {
          ways: [
            ['**Size of the desk**', 'Makes every letter and panel larger or smaller.'],
            ['**Volume bars**, **Positions and orders on chart**', 'What the charts show.'],
            ['**Alert sound**, **Fill and refusal sounds**', 'And how loud they are.'],
            ['**Order defaults**', 'The order type, leverage and sizes that a new ticket starts with.'],
            ['**Max slippage**', 'The worst price you accept, for orders and for closes at the market.'],
            ['**Trading keys**', 'Off, if you don’t want to trade with [keys](desk).'],
          ],
        },
        'The order you are writing and the trades you have stay as they are.',
      ],
    },
    {
      title: 'Under your account',
      has: [
        {
          ways: [
            ['**Language**', 'English or Spanish. Without a choice, your browser decides.'],
            ['**Hide my amounts**', 'In every room, on this device. The eye at the top does the same.'],
            ['**Notifications**', 'What may reach you, and where.'],
            ['**Colour of the app**', 'A few dark colours. There is no light mode.'],
            ['**Automatic sign-out**', 'After how long without you.'],
          ],
        },
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'A tight slippage can leave you in a trade.',
              'If the price is worse than your limit, part of an order or a close stays unfilled. A [stop loss](stop-loss) keeps a limit of its own.',
            ],
            [
              'Some texts are still in English.',
              'Where a sentence has no Spanish yet, you read the English one. Search understands English best.',
            ],
            [
              'An alert sound needs a press.',
              'After a reload, click the page once. In a tab behind others it can come late or not at all.',
            ],
            ['There is one currency.', 'Amounts are in dollars.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open the Desk', desktop: { room: 'desk' } },
  next: ['desk', 'sign-in', 'phone'],
} satisfies Page;
