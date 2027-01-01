import type { Page } from '../kinds.ts';

export default {
  id: 'protected',
  title: 'Protected money and a frozen account',
  part: 'Stay safe',
  asked: [
    'protected money',
    'protected account',
    'main key',
    'everyday wallet',
    'guardians',
    'heir',
    'inheritance',
    'freeze',
    'freeze my account',
    'frozen',
    'frozen account',
    'unfreeze',
    'hacked',
    'stolen',
  ],
  about: ['Protected money', 'Somebody got in', 'Account and security'],
  opens:
    'Protected money lies at an address of its own, and only a small amount a day can leave it without your main key. Freezing your account is the emergency stop: nothing new goes out.',
  parts: [
    {
      title: 'If somebody is in your account',
      has: [
        {
          steps: [
            'Type `freeze` in Search, and press Enter. If it asks for your password, type it.',
            'Hold **Hold to freeze**. Every device is signed out, this one too.',
            'If you have protected money here, your device asks for your face or finger once: that signs the stop on the network.',
            'If you think a stranger was in, type `somebody got in` instead. That also goes through what they could have changed.',
          ],
        },
      ],
    },
    {
      title: 'Do this today',
      has: [
        'Open your account and press **Add a passkey**. You need it, or an authenticator, to open a frozen account again by yourself. Without one, only support can do it.',
      ],
    },
    {
      title: 'What a freeze does',
      has: [
        {
          facts: [
            ['It stops', 'new orders, payments and bills. They aren’t caught up later: you say yes again.'],
            [
              'It doesn’t stop',
              'your open trades. Their [stop loss](stop-loss) stays at the exchange, and you can still close them at the market.',
            ],
            [
              'It stops on the network too',
              'your protected money: its everyday wallet and everything pending there, if its main key or that wallet is open on this device. Only your main key names a wallet again.',
            ],
            ['It can’t reach', 'what has left already, or what somebody with the key of a wallet takes out of that wallet itself.'],
          ],
        },
        'The page lists what goes on and what doesn’t for your own account.',
      ],
    },
    {
      title: 'How protected money works',
      has: [
        {
          facts: [
            [
              'Your everyday wallet',
              'pays out of it, up to the limit you chose for a day. If that wallet is stolen, this is the most it can take in a day.',
            ],
            ['Your main key', 'does everything else. It is made on your phone with your face or finger, and we don’t have it.'],
            ['Your friends', 'bring you back. Of four, two are enough if you lose the phone, and three if somebody stole your main key.'],
            ['Your heir', 'can ask for it after a long silence. You can stop that by showing that you are there.'],
          ],
        },
        'Anything larger than the limit waits first. If it wasn’t yours, stop it in that time: after the wait it goes out.',
      ],
    },
    {
      title: 'Set it up',
      has: [
        {
          steps: [
            'Open Money and press **Protected money**, or type `protected money` in Search.',
            'On a laptop, choose the **Daily limit** and how many **Friends**. The table shows what happens on each bad day, and after how long. Then point your phone’s camera at the code.',
            'On the phone, press **Create main key**. It asks for your face or finger twice.',
            'Name your friends, and hold to protect. Four are best, because one of them can be away. Three are the fewest.',
          ],
        },
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['It doesn’t cover', 'money in trading, or what lies in the everyday wallet itself.'],
            [
              'With the app closed, we warn only you.',
              'Turn notifications on at your protected money. Your friends and your heir hear of it only while their app is open.',
            ],
            ['No outside expert has checked the contract yet.', 'The page says so too.'],
            ['While the money isn’t real, the waits are minutes.', 'With real money they will be days.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open my account', desktop: { room: 'account' }, phone: { room: 'account' } },
  next: ['money', 'walk-away', 'pay'],
} satisfies Page;
