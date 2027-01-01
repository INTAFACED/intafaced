import { spendable } from '@intafaced/spendable';
import { usd } from '../../base/cents.ts';
import { dec, str } from '../../../data/decimal.ts';
import type { Page } from '../kinds.ts';

/** Somebody with money in every place: the same sum as on their own Pay page says what they can spend. */
const HAS = { trading: 6000, wallet: 300, spending: 200, bill: 50 } as const,
  CAN = spendable({
    spending: { balance: dec(String(HAS.spending))!, held: 0n, bills: dec(String(HAS.bill))! },
    wallet: { balance: dec(String(HAS.wallet))!, promised: 0n },
  });
const dollars = (n: number | string): string => usd(String(n), { places: 0 });
const spends = (pocket: string): string => dollars(str(CAN.parts.find((one) => one.pocket === pocket)?.amount ?? 0n)),
  now = dollars(str(CAN.now!)),
  card = dollars(str(CAN.card!)),
  all = dollars(HAS.trading + HAS.wallet + HAS.spending);

export default {
  id: 'money',
  title: 'What is your money doing?',
  part: 'Your money',
  asked: [
    'money',
    'you can spend',
    'what can i spend',
    'how much can i spend',
    'can i spend',
    'spending',
    'trading account',
    'where is my money',
    'balance',
    'everything you have',
    'you can send now',
    'available',
  ],
  about: ['You can spend'],
  opens:
    'Your money lies in separate places: some of it can pay for things now, and some is there to trade with. “You can spend” is the part that can pay.',
  parts: [
    {
      title: 'The places',
      has: [
        {
          facts: [
            ['Trading', 'pays for trades and carries their losses. It never pays a shop or a friend directly.'],
            ['Your wallet', 'is your own address. Coins and dollars there can be sent to anybody.'],
            ['Spending', 'pays your card and your bills.'],
            [
              'Savings',
              'earn until you need them. What can come back at once counts as spendable, and pays what your wallet lacks at a shop.',
            ],
          ],
        },
        'A place you have never used may not be shown.',
      ],
    },
    {
      title: 'An example',
      has: [
        {
          table: [
            ['You have', 'Amount', 'You can spend'],
            ['Trading', dollars(HAS.trading), '$0'],
            ['Your wallet', dollars(HAS.wallet), spends('wallet')],
            [`Spending, with ${dollars(HAS.bill)} set aside for a bill`, dollars(HAS.spending), spends('spending')],
            ['Together', all, now],
          ],
        },
        `**Everything you have** is the ${all}. **You can spend** is the ${now}.`,
      ],
    },
    {
      title: 'Who can use it',
      has: [
        {
          facts: [
            ['Your card', `takes from Spending alone. Here that is ${card}.`],
            [
              'A person',
              `is paid from your wallet, and savings fill it up. Here that is ${spends('wallet')}. Once you type a name, the figure changes to **You can send now**.`,
            ],
          ],
        },
        'Left out are bills you set aside, card purchases that a shop hasn’t collected yet, and payments you have signed. If you set a limit for 24 hours, the figure shows what may still go today. A place that can’t be read is named and not counted.',
      ],
    },
    {
      title: 'Spend what is in Trading',
      has: [
        {
          steps: [
            'Open Money. Under **You can spend** stand the amount that can come from Trading, the fee and what you receive.',
            'Press **Transfer from Trading** and change the amount if you want less.',
            'Read the review: the fee, what arrives, and how long it takes. With trades open it also says whether the remaining margin covers each one to its [stop loss](stop-loss).',
            'Hold the button to send it.',
          ],
        },
        'Part of Trading is held as margin by your open trades and your waiting orders. Only the rest can leave.',
        'While your limit for 24 hours keeps money back, **Transfer from Trading** isn’t shown: a transfer wouldn’t raise what you can spend today.',
      ],
    },
    {
      title: 'How you know it worked',
      has: ['The amount leaves Trading at once and shows as on its way. When it has arrived, **You can spend** goes up by it.'],
    },
  ],
  act: { words: 'Open Money', desktop: { room: 'money' }, phone: { room: 'money' } },
  next: ['leverage', 'stop-loss'],
} satisfies Page;
