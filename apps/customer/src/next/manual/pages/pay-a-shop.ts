import type { Page } from '../kinds.ts';

export default {
  id: 'pay-a-shop',
  title: 'Pay a shop, an invoice or a link',
  part: 'Pay and get paid',
  asked: [
    'pay a shop',
    'pay a shop abroad',
    'scan a code',
    'QRIS',
    'rupiah',
    'paynow',
    'promptpay',
    'duitnow',
    'pix',
    'upi',
    'pay an invoice',
    'pay a bill',
    'pay a link',
    'payment page',
    'iban',
    'bank transfer',
  ],
  about: ['Pay a shop by QRIS', 'Pay a shop abroad', 'Pay a received invoice', 'Bank money', 'Public payment page'],
  opens: 'Scan the code at a till and pay in dollars, and the shop gets its own money. An invoice and a payment link work much the same.',
  parts: [
    {
      title: 'At a till',
      has: [
        {
          steps: [
            'Open Pay and press **Scan a shop’s code**. Point it at the code, or paste it.',
            'Read the price in the shop’s money and in dollars, with the rate and every fee.',
            'Hold the button. It says **Paid** when the shop has its money.',
          ],
        },
        'It reads the codes of Indonesia, Singapore, Thailand, Malaysia, Brazil and India. Our part is 2% at most. In Indonesia it is nothing on your first $300 a month if you trade here.',
      ],
    },
    {
      title: 'An invoice',
      has: [
        'Paste its text into the line at the top of Pay. Check what we read from it, and press **Check account with bank**. Then pay now. Dollars in Spending can also wait for the day it is due.',
        'The text stays on your device. If a supplier you know suddenly has another account, call them on a number you already had.',
        'More than $1,000 to somebody new, or over a tenth more than before, waits 24 hours: press **Hold to set up**, and every device of yours is told. After that you have seven days to pay it, with one signature. One press stops it.',
      ],
    },
    {
      title: 'A link somebody sent you',
      has: [
        'The page says who is paid, how much, and how often. You pay from your account here, from a wallet of your own, or from an exchange. You need no account for it, and a subscription can be stopped on the same page.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'Only simulated shops can be paid.',
              'Under the scan button you find some to try. A real shop is refused, and nothing leaves your account.',
            ],
            [
              'No answer yet?',
              'Don’t pay again, and don’t show the code again. The app finds out first, and money that didn’t arrive comes back.',
            ],
            [
              'Money goes to a bank account, and doesn’t come from one.',
              'You have no account number of your own here. To add money, [send dollars to your wallet](move-money).',
            ],
            ['A shop that doesn’t take us', 'may still sell a [pass](shop-pass) you can pay with.'],
            ['“This page names another address”?', 'Then somebody may have changed the link. Pay nothing, and ask the seller.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Open Pay', desktop: { room: 'more', part: 'pay' }, phone: { room: 'more', part: 'pay' } },
  next: ['pay', 'shop-pass', 'card'],
} satisfies Page;
