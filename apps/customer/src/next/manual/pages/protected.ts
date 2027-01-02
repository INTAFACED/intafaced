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
    'allowance',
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
            'With protected money here, your device asks for your face or finger once: that signs the stop on the network.',
            'If you think a stranger was in, type `somebody got in` instead. It also shows what they could have changed.',
          ],
        },
      ],
    },
    {
      title: 'Do this today',
      has: [
        'Open your account and press **Add a passkey**. It, or an authenticator, opens a frozen account again. Without one, only support can.',
      ],
    },
    {
      title: 'What a freeze does',
      has: [
        {
          facts: [
            ['It stops', 'new orders, payments and bills. You say yes again later.'],
            ['It doesn’t stop', 'your open trades. Their [stop loss](stop-loss) stays at the exchange, and you can still close them.'],
            [
              'It stops on the network too',
              'your protected money: its everyday wallet, every allowance and everything pending, if its main key or that wallet is open here. Only your main key names a wallet again.',
            ],
            ['It can’t reach', 'what has left already, or what somebody takes out of a wallet whose key they have.'],
          ],
        },
      ],
    },
    {
      title: 'How protected money works',
      has: [
        {
          facts: [
            ['Your everyday wallet', 'pays out of it, up to your daily limit. Stolen, it can take no more than that a day.'],
            ['Your main key', 'does everything else. It is made on your phone, and we don’t have it.'],
            ['Your friends', 'bring you back. Of five, three are enough if you lose the phone, and four if somebody stole your main key.'],
            [
              'Allowances',
              'let a person or an app take money by itself: so much a day and in all, until a day you choose and, if you like, only to named shops. All together stay under your daily limit.',
            ],
            ['Your heir', 'can ask for it after a long silence. One press of yours stops that.'],
          ],
        },
        'Anything larger than the limit waits first. If it wasn’t yours, stop it before it goes out.',
      ],
    },
    {
      title: 'Set it up',
      has: [
        {
          steps: [
            'Open Money and press **Protected money**, or type `protected money` in Search.',
            'On a laptop, choose the **Daily limit** and **Friends**. Then point your phone’s camera at the code.',
            'On the phone, press **Create main key**. It asks for your face or finger twice.',
            'Name your friends, and hold to protect. Five are best, three the fewest. Under five, any two can take the account over unless you stop them.',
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
              'Turn notifications on there. Friends and heir hear of it only while their app is open.',
            ],
            ['No outside expert', 'has checked the contract yet.'],
            ['The waits are minutes', 'while the money isn’t real. With real money, days.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open my account', desktop: { room: 'account' }, phone: { room: 'account' } },
  next: ['money', 'walk-away', 'pay'],
} satisfies Page;
