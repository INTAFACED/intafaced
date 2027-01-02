import type { Page } from '../kinds.ts';

export default {
  id: 'sign-in',
  title: 'Signing in, and getting back in',
  part: 'Start here',
  asked: [
    'sign in',
    'sign up',
    'log in',
    'login',
    'create an account',
    'password',
    'passkey',
    'authenticator',
    '2fa',
    'two factor',
    'forgot password',
    'forgot my password',
    'reset password',
    'locked out',
    'can’t sign in',
    'lost my phone',
    'recovery code',
    'recovery codes',
    'sign-in lock',
  ],
  answers: [
    {
      title: 'Bring a friend makes your link',
      says: 'Open your account, press **Bring a friend**, then **Make my link**. You see how many joined, never who. It pays no reward.',
      asked: [
        'how do i invite a friend',
        'can i invite a friend',
        'can i invite friends',
        'how do i invite someone',
        'how do i bring a friend',
        'how do i refer a friend',
      ],
    },
    {
      title: 'Can’t get in? sets a new one',
      says: 'It stands on the sign-in page. A link comes by mail, and the new password signs you out everywhere else. You can also sign in with a code from your mail.',
      asked: ['i forgot my password', 'how do i reset my password', 'what if i forget my password'],
    },
  ],
  about: ['Sign in and sign up', 'Get back in', 'Lock on sign-in changes'],
  opens:
    'You sign in with a code from your mail, a passkey, a password, or a wallet. If one of them is gone, another one still opens the account.',
  parts: [
    {
      title: 'The first time',
      has: [
        {
          steps: [
            'Press **Create an account** on the sign-in page and type your email.',
            'Type the 6 digits from the mail.',
            'Answer what is asked about you, and choose a password.',
          ],
        },
        'We make a [wallet](wallets) for you. You can connect your own later.',
      ],
    },
    {
      title: 'Bring a friend',
      has: [
        'Open **Your account**, press **Bring a friend** and then **Make my link**. Whoever opens it makes an account of their own. You see how many joined with it, never who. It pays no reward.',
      ],
    },
    {
      title: 'Make it harder to break in',
      has: [
        'At first a code from your mail opens the account alone. So whoever reads your mail gets in. Your account, at the top right, shows what a stranger could do with each thing.',
        {
          ways: [
            ['**Add a passkey**', 'Your fingerprint, your face, or the code of this device.'],
            [
              '**Add an authenticator**',
              '6 digits from an app on your phone. Write down the recovery codes that come with it. Each works once.',
            ],
            ['**Ask for my passkey at every sign-in**', 'Only this makes the passkey a lock. Until then it is one more way in.'],
          ],
        },
      ],
    },
    {
      title: 'You can’t get in',
      has: [
        'Press **Can’t get in?** on the sign-in page, and choose what you lost.',
        {
          ways: [
            ['**My password**', 'A link comes by mail. A new password signs you out everywhere else.'],
            ['**My handle**', 'It comes by mail. You can also sign in with the mail address itself.'],
            [
              '**My authenticator**',
              'If the recovery codes are gone too, you prove who you are and wait. The page says for how long. We write to all your addresses, and any device that is signed in can stop it.',
            ],
            ['**My account is frozen**', 'Say why it should be opened. A person reads it.'],
          ],
        },
      ],
    },
    {
      title: 'Somebody else is in',
      has: [
        'Under **Signed in now** you see every device. Sign one out there, or press **Freeze everything**: it signs everyone out, and nothing new starts until you open it again.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['We don’t say whether an address has an account.', 'You read the same words either way, so check the address yourself.'],
            [
              'Changes to signing in can be locked.',
              'Then your account says who locked them and until when. If it was you, you can ask there to unlock them.',
            ],
            ['A password doesn’t bring back a wallet.', '[Write down its key](wallets) as well.'],
          ],
        },
      ],
    },
  ],
  next: ['wallets', 'protected', 'help'],
} satisfies Page;
