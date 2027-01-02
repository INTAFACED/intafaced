/**
 * What the page about security says, and the test that holds each line. `lines.test.ts` fails when one of these tests is gone or renamed, so a line can't
 * stay behind once what it says isn't checked any more: take the line away with it, or name the test that holds it now.
 */
export interface Line {
  readonly says: string;
  readonly more: string;
  /** The file, and the name of the test in it. */
  readonly holds: readonly [file: string, test: string];
}
export interface Part {
  readonly title: string;
  readonly lines: readonly Line[];
}
const IDENTITY = 'services/svc-identity/src/auth/',
  VENUE = 'services/svc-trade/src/venue/';

export const PARTS: readonly Part[] = [
  {
    title: 'Your money',
    lines: [
      {
        says: 'The key that trades for you can’t take money out.',
        more: 'Taking money out needs your own wallet.',
        holds: [
          `${VENUE}session-key.test.ts`,
          'the session key trying a withdrawal is refused agent_not_permitted before any step-up, and nothing is stored or sent',
        ],
      },
      {
        says: 'A withdrawal is signed for what you read.',
        more: 'Your device holds the amount, the address and the network against the page. If our servers send anything else, it isn’t signed.',
        holds: [
          'apps/customer/src/features/protocol/embedded-wallet/own-withdrawal.test.ts',
          'a withdrawal %s is signed for the amount and the address on the page, and for nothing else',
        ],
      },
      {
        says: 'One yes sends one order.',
        more: 'Also when you press twice or confirm in two tabs.',
        holds: [
          'apps/customer/src/next/live/orders/orders.test.ts',
          'sends one order when two tabs confirm at once, and when the second one confirms its older review',
        ],
      },
      {
        says: 'Every trade says who holds its stop.',
        more: 'A stop at the exchange works without us. One that our server holds needs us to be up.',
        holds: ['apps/customer/src/next/live/server-stop.test.ts', 'stands on the position, and every verdict says who holds it'],
      },
    ],
  },
  {
    title: 'Your account',
    lines: [
      {
        says: 'Your second step can’t be skipped.',
        more: 'With an authenticator on your account, neither a password nor a code from your mail opens it alone.',
        holds: [
          `${IDENTITY}login-code.pg.test.ts`,
          'a code never signs in an account with an authenticator without it; the code stays good until it comes',
        ],
      },
      {
        says: 'Guessing is stopped.',
        more: 'After five wrong codes the account takes none for a while, not even the right one.',
        holds: [
          `${IDENTITY}attempt-lockout.test.ts`,
          'locks after 5 wrong codes; a correct code during the lock is refused and consumes neither a TOTP step nor a recovery code',
        ],
      },
      {
        says: 'Being signed in isn’t enough to change how you sign in.',
        more: 'Once you have a passkey or an authenticator, adding or removing one asks for it again.',
        holds: [
          `${IDENTITY}factor-step-up-lock.pg.test.ts`,
          'refuses stolen mfa:true session without a fresh step-up on every add/remove passkey and TOTP enrol door',
        ],
      },
      {
        says: 'A changed email address is told to the old one.',
        more: 'If you had confirmed the old address, that mail holds a link that freezes the account.',
        holds: [
          `${IDENTITY}factor-changed-notice.pg.test.ts`,
          'the old address hears of an e-mail change, also when the first send fails, and only a confirmed one gets a link to freeze',
        ],
      },
      {
        says: 'You can freeze your account.',
        more: 'It signs out every device and ends every API key. Some payments can still go through, and open positions and permissions you gave outside the app can stay active.',
        holds: [
          `${IDENTITY}self-freeze.pg.test.ts`,
          'revokes every session and key, records one open freeze, and a repeat changes nothing',
        ],
      },
    ],
  },
  {
    title: 'Who else can see or do something',
    lines: [
      {
        says: 'Our servers show your orders to no other customer.',
        more: 'Somebody else who asks for one gets the same answer as for an order that doesn’t exist.',
        holds: [`${VENUE}venue-convert.money.test.ts`, 'says accepted for an order the venue holds, and knows no order of another person'],
      },
      {
        says: 'An assistant’s key can’t take money out.',
        more: 'A key for an AI can’t withdraw, pay out or change your settings, whatever it is told.',
        holds: [
          `${IDENTITY}developer-keys.test.ts`,
          'refuses a refund, payout, withdrawal or settings permission on an agent key, naming the agent restriction',
        ],
      },
    ],
  },
];

/** What none of it can do. Nothing here is softened: somebody decides by it how much they bring. */
export const LIMITS: readonly (readonly [says: string, more: string])[] = [
  ['Staff with operator permission can see your account.', 'They can look up your balances, orders and payments without asking you first.'],
  ['A stop doesn’t promise its price.', 'In a fast market it can fill far from it.'],
  ['Your own wallet is yours alone.', 'Whoever has its key or recovery words can empty it, and nobody can bring that back.'],
  ['The exchange is public.', 'Whoever knows the address of your account there can look up its trades, without us.'],
  ['What you sign elsewhere is out of our sight.', 'We can’t stop a permission you give to another site.'],
  ['No outside expert has checked our code yet.', 'Our own tests are what stands behind this page.'],
];

/** For somebody who thinks that a stranger is in. Written as the manual is: `a line for Search`. */
export const STEPS: readonly string[] = [
  'Open Search, type `freeze` and press Enter. Hold the button, and every device is signed out.',
  'If you think a stranger was in, type `somebody got in` instead. It also shows what they could have changed.',
  'Write to us from Help in the app. We never ask for a password, a code or recovery words.',
];

/** For somebody who found a way in that shouldn't be there. It names no address: there is none until the founders choose one. */
export const FOUND: readonly string[] = [
  'Write to us first, from Help in the app: what you did and what you saw. You need an account for that.',
  'Show it with your own account only. Never open somebody else’s data and never move their money.',
  'Please tell nobody else until it is repaired.',
];
