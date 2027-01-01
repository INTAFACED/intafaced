import type { Page } from '../kinds.ts';

export default {
  id: 'leaders',
  title: 'Trading groups, payouts and a record of your trades',
  part: 'Pay and get paid',
  asked: [
    'trading group',
    'join a group',
    'leave a group',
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
      title: 'You lead one',
      has: [
        'Open **Partner desk** from **Everything you can do**. It compares what your broker pays with what a link here would, and makes the link. You earn a part of our fee for as long as your members trade.',
      ],
    },
    {
      title: 'Pay many people at once',
      has: [
        '**Payout desk** pays a list in one transaction out of your own wallet. Put in your list, check every name and amount, and sign once.',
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
