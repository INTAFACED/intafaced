import type { Page } from '../kinds.ts';

export default {
  id: 'wallets',
  title: 'Your wallet, and getting back into it',
  part: 'Your money',
  asked: [
    'wallet',
    'my wallet',
    'own wallet',
    'metamask',
    'connect a wallet',
    'create a wallet',
    'switch wallets',
    'seed phrase',
    'private key',
    'back up the wallet',
    'wallet recovery',
    'lost phone',
    'lost wallet',
    'new phone',
    'trading permission',
    'allow trading',
  ],
  about: ['Wallets', 'Back into a lost wallet', 'Trading permission'],
  opens:
    'Your wallet is your own address for coins and dollars, and it signs what you send. We never have its key, so make sure today that you can get back into it.',
  parts: [
    {
      title: 'Find it',
      has: [
        'Open your account at the top right, and press **Your wallet**. The page shows its address, and what opens it if you lose this device. Type `wallet` in Search to go to the same place.',
      ],
    },
    {
      title: 'One we make with you, or your own',
      has: [
        {
          facts: [
            [
              '**Create wallet**',
              'makes a new one. It opens with a passkey, which is your fingerprint, face or device PIN, or simply with your sign-in. The page says which.',
            ],
            [
              '**Connect an existing wallet**',
              'takes one you have, such as MetaMask. On a laptop, open the app in the browser where it is installed. On a phone, open it inside that wallet’s own app.',
            ],
          ],
        },
        '**Everything you have** counts all your wallets together. Trades and payments use the one that is open. Switching moves nothing.',
      ],
    },
    {
      title: 'Before you lose your phone',
      has: [
        'Read the line **If you lose this device:** on the wallet’s page. If it says that nobody can open the wallet again, add a second way in:',
        {
          facts: [
            ['**Add a passkey**', 'on another device, or on a security key.'],
            ['**Let an email code back in**', 'so that a code by mail opens it after a wait.'],
            ['**Write down its key**', 'to open it in any other wallet. It is shown once. Whoever reads it has your money.'],
          ],
        },
      ],
    },
    {
      title: 'If you have lost it',
      has: [
        {
          steps: [
            'Sign in on a new device and open the wallet’s page.',
            'If you had allowed the email code, press **Begin** beside **Get a new passkey by email**.',
            'Wait. Every device of yours is told, and each can stop it. That protects you if somebody else asked.',
            'Press **Email me the code**, type it, and make a new passkey.',
          ],
        },
        'Without a second way in, and without a copy of your passkey, nobody can open the wallet. We can’t either.',
      ],
    },
    {
      title: 'Who may trade for it',
      has: [
        'Before the first order, this device asks for permission to send orders for your wallet. It can trade, and it can’t take money out. Your account lists it under **Who may act for you**, with the day it ends. **End it** takes it back at once.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['Your account and your wallet are two things.', 'A new password for the account doesn’t open a lost wallet.'],
            ['Nobody here ever asks for your key.', 'Whoever does wants your money.'],
            ['A [freeze](protected) doesn’t reach the key itself.', 'If somebody has it, move your money to another wallet.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open my account', desktop: { room: 'account' }, phone: { room: 'account' } },
  next: ['move-money', 'protected', 'money'],
} satisfies Page;
