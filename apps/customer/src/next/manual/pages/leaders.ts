import type { Page } from '../kinds.ts';

export default {
  id: 'leaders',
  title: 'Trading groups, payouts and a record of your trades',
  part: 'Pay and get paid',
  asked: [
    'trading group',
    'join a group',
    'leave a group',
    'group page',
    'group markets',
    'shared desk',
    'copy a desk',
    'copy a scan',
    'live session',
    'lessons',
    'start a group',
    'group leader',
    'leader',
    'affiliate',
    'partner',
    'partner desk',
    'partners',
    'referral',
    'payout desk',
    'pay a team',
    'payroll',
    'pay a list',
    'track record',
    'trader’s record',
    'proof of trades',
  ],
  about: ['A leader’s trading group', 'Partner desk', 'Payout desk', 'A trader’s record'],
  opens: 'Trade in somebody’s group, pay a whole list of people, or prove what an address made. Each has a page of its own.',
  parts: [
    {
      title: 'You were invited to a group',
      has: [
        'The link says who invites you and what a trade pays them. Read it, and press the button to join. It also says what you would pay without the group.',
        'The leader never sees your name, your address, your balance or a single trade, and can’t trade for you. New terms need your yes. You are in one group at a time, and can leave whenever you like.',
      ],
    },
    {
      title: 'The page of your group',
      has: [
        'Open **Trading group** from **Everything you can do**. You see the markets your group is watching, with live prices. On a computer a press opens one on your desk, on the phone it opens the coin.',
        'The leader can share scans and a desk. Look first, then press **Copy**. It comes beside what you have, and nothing of yours changes. Live sessions stand in your own time.',
        'If the leader shows how they trade, you see every futures trade closed in the last 90 days, after fees and funding, losses included. What isn’t counted is said under it.',
      ],
    },
    {
      title: 'You lead one',
      has: [
        'Open **Trading group** and give yours a name, or start it on **Partner desk**. Copy the link and send it to your members. You earn a part of our fee for as long as they trade.',
        'On the same page you pick the markets, share scans and one of your desks, and add sessions. Your results stay hidden until you press **Show to members**, and you can stop at any time. You can’t leave a trade out.',
        '**Partner desk** compares what your broker pays with what a link here would, and shows what you earned.',
      ],
    },
    {
      title: 'Pay many people at once',
      has: [
        'Open **Payout desk** in **Money**. Give your firm’s name, and say by their @name who approves with you. You get a link for them. They open it signed in under that name, and nobody else can.',
        'Press **New payout** and paste your list, one person a line: address, amount, name. Check it, then hold to approve. Whoever approves with you sees the same list and total, and approves with their own wallet. Then everybody is paid in one transaction out of your wallet, and it stands in **Activity**.',
        'You can take a payout back until it is sent. An approval lasts a day at most.',
      ],
    },
    {
      title: 'Prove what you made',
      has: [
        'Open **A trader’s record** and paste a public Hyperliquid address. You get every trade and every fee in one file, and the page can check whether such a file is genuine. It needs no key. It takes ten minutes or more, and you can close the page meanwhile.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'Not every address gets a signed record.',
              'If something is missing at the exchange, you see the figures without a signature.',
            ],
            ['A record isn’t a tax return.', 'For that there is the [tax report](results).'],
            ['The money in groups and payouts isn’t real.', 'Nobody earns or is paid real dollars there.'],
            ['Know who sent the link.', 'We haven’t checked the name of a group or of its leader.'],
          ],
        },
      ],
    },
  ],
  next: ['follow', 'pay', 'results'],
} satisfies Page;
