import type { Page } from '../kinds.ts';

export default {
  id: 'move-money',
  title: 'Add, withdraw and send money',
  part: 'Your money',
  asked: [
    'add money',
    'deposit',
    'withdraw',
    'withdraw money',
    'take money out',
    'transfer',
    'transfer money',
    'move money',
    'send crypto',
    'send usdc',
    'send to an address',
    'network',
    'top up',
  ],
  about: ['Money', 'Send to an address'],
  opens:
    'Money shows where your dollars and coins lie, and moves them: in from outside, between Trading and your wallet, or on to any address. What was sent to an address can’t be called back.',
  parts: [
    {
      title: 'Add money',
      has: [
        {
          steps: [
            'Open Money and choose **Add money**. On the phone it is **Add**.',
            'Press **Copy the address** and send dollars to it from your other wallet or exchange.',
            'Use exactly the coin and the network the page names. Anything else may be lost.',
            'To trade with it, move it from your wallet to Trading.',
          ],
        },
        'Bringing money in is free here. The sender pays the network.',
      ],
    },
    {
      title: 'Withdraw from Trading',
      has: [
        {
          steps: [
            'In Money, choose **Withdraw**, then **Your wallet** or **An address**, and type an amount. Only dollars can leave: sell a [coin](buy-a-coin) first.',
            'Press **Review**. It shows the fee, what arrives, on which network and about when.',
            'Hold the button. Your wallet signs.',
          ],
        },
        'Margin of open trades and money behind waiting orders has to stay. The form shows how much can go.',
      ],
    },
    {
      title: 'Send to an address',
      has: [
        {
          steps: [
            'In Money, choose **Withdraw**, then **An address**, and paste it. That money leaves Trading. To send from your wallet, press **To an address** beside or under **People**.',
            'Check the amount and press **Review**.',
            'Compare the whole address. For one you never sent to before, type its last four characters.',
            'Hold the button.',
          ],
        },
        'Somebody who is here too is easier to [pay by name](pay).',
      ],
    },
    {
      title: 'Know where it is',
      has: [
        'The amount shows as **On its way** until it has arrived. Press it to see each step and the time it should arrive. Activity keeps all of them.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['You can’t undo it.', 'A wrong address or network can mean that the money is gone, and we can’t fetch it.'],
            ['Less arrives than leaves.', 'The fee is taken out of a withdrawal. You see both amounts before you confirm.'],
            [
              'Less money in Trading means less cover.',
              'The [liquidation](leverage) of your cross trades comes closer. The review says so.',
            ],
            ['It never goes twice.', 'If an answer is late, the page says so and finds out first. Don’t send it again yourself.'],
            [
              'Money we gave you can’t leave.',
              'While the money here isn’t real, don’t send real money to that address. It wouldn’t arrive in your account.',
            ],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open Money', desktop: { room: 'money' }, phone: { room: 'money' } },
  next: ['money', 'wallets', 'pay'],
} satisfies Page;
