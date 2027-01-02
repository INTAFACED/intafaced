import type { Page } from '../kinds.ts';

export default {
  id: 'pay-yourself',
  title: 'Pay yourself from your wins',
  part: 'Pay and get paid',
  asked: ['pay yourself', 'pay myself', 'payday', 'salary', 'income', 'weekly payout', 'set aside a bill', 'rent', 'monthly bill', 'bills'],
  about: ['Payday'],
  opens: 'Each Friday a share of what you won is ready for your wallet, and one press brings it there. Weeks without a win pay nothing.',
  parts: [
    {
      title: 'Choose your Friday',
      has: [
        {
          steps: [
            'Open Money and press **Pay yourself**, then **Choose my Friday**.',
            'Choose **Share of wins**, for example 50%, or **Fixed amount**.',
            'Press **Set my Friday** and **Confirm**. It says which Friday is the first.',
          ],
        },
        'You needn’t wait for it: if the last seven days made enough, one button pays you for this week now. The Friday after counts only what you win from then on.',
        '**Compare** shows what your last 90 days would have paid you, as soon as you have closed a trade.',
      ],
    },
    {
      title: 'When it is Friday',
      has: [
        'Money and Home say how much is ready. Look at it and press **Move to wallet**. Nothing moves without that press, and what you don’t take stays ready.',
        'If your open trades need some of it, only the rest can leave. No trade is closed for a payday.',
      ],
    },
    {
      title: 'Set aside a bill',
      has: [
        'This is for dollars in Spending. If all yours lie in your own wallet, the button isn’t there, and you [pay a bill in Pay](pay-a-shop) when it is due.',
        'Press **Set aside a bill**, type a name, the dollars and the day it is due, and read the review. The money is put aside and goes out on that day. A bill can come back every month: **Skip this month** leaves one out, and **Stop monthly bill** ends it.',
        'A bill of more than $1,000 to somebody new, or for over a tenth more than before, leaves 24 hours after we told you at the earliest. One press stops it.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['Only new wins count.', 'After a loss you first earn it back. The same win never pays twice.'],
            ['You can stop any time.', '**Pause payday** is on the same page. Bills you have set aside keep their dates.'],
            [
              'A bill goes to a made-up company.',
              'No bank is connected here, and nobody real is paid. So go on paying your rent the way you do.',
            ],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open Money', desktop: { room: 'money' }, phone: { room: 'money' } },
  next: ['money', 'results', 'own-limits'],
} satisfies Page;
