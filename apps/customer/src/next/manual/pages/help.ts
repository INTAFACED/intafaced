import type { Page } from '../kinds.ts';

export default {
  id: 'help',
  title: 'Get help, decide who may act for you, or close the account',
  part: 'Stay safe',
  asked: [
    'support',
    'contact',
    'status page',
    'outage',
    'contact support',
    'write to us',
    'customer service',
    'complaint',
    'manual',
    'programs',
    'api key',
    'api keys',
    'who may act for me',
    'your ai',
    'my ai',
    'connect an ai',
    'mcp',
    'download my data',
    'close my account',
    'delete my account',
    'delete account',
  ],
  answers: [
    {
      title: 'You and our staff',
      says: 'Nobody else here sees your trades. A link you share shows one trade. At the exchange, whoever knows your wallet’s address can look its trades up.',
      asked: [
        'who can see my trades',
        'who sees my trades',
        'who can see my account',
        'who can see my balance',
        'can other people see my trades',
        'are my trades private',
        'are my trades public',
      ],
    },
  ],
  about: [
    'Help and support',
    'Manual',
    'Programs and keys',
    'Your AI',
    'Close the account or take the data',
    'Status page',
    'Security page',
  ],
  opens:
    'Ask Search first: type what you want to know, and it answers or opens the page of this manual. If that isn’t enough, a person reads what you write to us.',
  parts: [
    {
      title: 'Write to a person',
      has: [
        {
          steps: [
            'Open your account at the top right and press **Write to us**.',
            'Choose what it is about, and say in your own words what happened.',
            'Press **Send it**. The answer comes in the same place.',
          ],
        },
        'Never write a password, a code or the key of your wallet. Nobody here asks for them. If you can’t sign in, press **Can’t get in?** on the sign-in page.',
      ],
    },
    {
      title: 'Is it us, or you?',
      has: [
        'Type `is it down` in Search and open **Is everything working?**. It says whether signing in, trading, moving money and alerts work right now. **What protects my money** says what protects you here, and where that ends. Both open without an account.',
      ],
    },
    {
      title: 'Who may act for you',
      has: [
        'Under **Who may act for you** stands everything that can act without asking you each time: this device, which sends the orders you confirm, other devices, and programs with a key. None of them can take money out. **End it** stops one.',
      ],
    },
    {
      title: 'A key for your own program',
      has: [
        'A spreadsheet or a script can read your trades, orders and balances with a key. It can’t trade or change anything.',
        {
          steps: [
            'Open **Who may act for you** and press **Make a key for a program**. It needs a passkey.',
            'Name it, confirm and copy the key. It is shown once and ends after 90 days.',
            'Your program sends two headers: `Authorization` with `Bearer` and the key, and `intafaced-version` with `2026-11-20`.',
          ],
        },
        'It names your wallet, whose address stands under **Your wallet**: `/api/v1/venue/positions?owner=0x…`, on this site. In the same way it reads `balances` and `orders/open`.',
        'Fills also need a start: `/api/v1/venue/fills?owner=0x…&since=2027-01-01T00:00:00Z`.',
      ],
    },
    {
      title: 'Your own AI',
      has: [
        'In **Your AI** you connect an assistant that runs on your computer and supports MCP. It can draft a strategy and [test it](test-an-idea). It can’t start one, send a payment or sign. What it prepares waits for your yes.',
      ],
    },
    {
      title: 'Close the account',
      has: [
        {
          steps: [
            'Close your trades and cancel the orders that wait.',
            'Open your account and press **Close my account**. It says what still stands in the way.',
            'Write down your [wallet’s key](wallets). Once the account is closed, only that key opens the wallet.',
            'Confirm with your passkey. Without one you are asked to add it first.',
          ],
        },
        'Closing moves no money. What is in your trading account and your wallet stays yours.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'The account can stay open.',
              'We look once more on the day it is to close. If something is open then, or can’t be read, it stays, and we say why.',
            ],
            [
              'Want your data first?',
              '**Download my data** in your account saves one file about the account and one with everything in Activity. The [tax report](results) is a third.',
            ],
          ],
        },
      ],
    },
  ],
  next: ['sign-in', 'wallets', 'protected'],
} satisfies Page;
