import type { Page } from '../kinds.ts';

export default {
  id: 'sell',
  title: 'Sell at a counter',
  part: 'Pay and get paid',
  asked: [
    'take a payment',
    'till',
    'my shop',
    'your shop',
    'open a shop',
    'sell',
    'merchant',
    'cashier',
    'cashiers',
    'refund a customer',
    'close the day',
    'new guests',
    'new customers',
    'supplier',
    'suppliers',
  ],
  about: ['Take a payment', 'Your shop', 'New guests', 'Dollar shop in Spanish', 'Rupiah shop in Indonesian'],
  opens:
    'You type a price, your buyer scans the code, and the dollars land in your wallet. With a shop you can add cashiers, cash and a day that closes.',
  parts: [
    {
      title: 'Take a payment',
      has: [
        {
          steps: [
            'Open **Take a payment**. The first time, give your shop the name that buyers read.',
            'Type the amount and what it is for.',
            'Press **Show code**. Your buyer scans it, or opens the link. It lasts 15 minutes.',
            'Wait until it says **Paid**, then hand over something valuable.',
          ],
        },
        'To give money back, open the sale and choose **Refund a part** or **Refund all of it**. Right after a sale the refund waits until the payment is confirmed and then leaves by itself, as long as the app is open. Until then you can cancel it. “Español”, at the top, puts the whole till into Spanish.',
      ],
    },
    {
      title: 'More than one person, or cash',
      has: [
        'Press **Cashiers, cash and closing the day**. A cashier gets a link and a PIN from you, works on their own phone, and sees only their own sales. A manager also sees every sale, closes the day and gives back up to the two amounts you set. Cash is counted beside what came by code.',
      ],
    },
    {
      title: 'A shop in Indonesia',
      has: [
        'Under **Your shop** a customer scans a QRIS code and you get rupiah, where this is open. It isn’t open everywhere yet. The page says so if it can’t be used.',
        '“Bahasa Indonesia”, at the top, puts the whole till and the cashiers’ sign-in into Indonesian. **Share receipt**, under a paid sale, hands your guest the receipt as a message.',
      ],
    },
    {
      title: 'Bring new guests',
      has: [
        'In your shop, **New guests** gives 10% of the first bill somebody ever pays there: half goes back to them, half to us. It is taken after seven days, and you set the most it may cost. Somebody who has paid you before doesn’t count.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['“Received” isn’t “Paid”.', 'It came, but the network could still undo it. That is fine for a coffee, not for a phone.'],
            [
              'Your shop has one wallet.',
              'The dollars come to the one you opened it with, and **Your dollars and suppliers** pays invoices from there.',
            ],
            ['The money is simulated.', 'Receipts say so too.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Take a payment', desktop: { room: 'more', part: 'till' }, phone: { room: 'more', part: 'till' } },
  next: ['pay', 'money', 'leaders'],
} satisfies Page;
