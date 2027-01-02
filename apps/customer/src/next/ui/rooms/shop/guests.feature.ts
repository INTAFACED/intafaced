import type { Feature } from '../../../feature';

export default {
  name: 'New guests',
  called: ['new customers', 'first bill', 'bring guests', 'money back from a shop', 'quiet hours'],
  for: 'A shop gives 10% of the first bill somebody ever pays there, and half of it goes back to them.',
  rooms: ['my/shop'],
  never: [
    'Taken once, after seven days, on what the shop kept.',
    'The guest reads how much and when before the hold.',
    'Never more in seven days than the owner set.',
    'Owner, cashiers and regulars are no new guests.',
    'The shop never reads who came.',
  ],
  reads: ['account'],
  changes: ['spendable'],
  marks: ['till_firsts', 'new_guests', 'newGuest'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/shop/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/shop/phone.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/shop/guests.tsx',
    'apps/customer/src/next/base/offer-hours.ts',
    'crates/svc-bank/src/automations/bank/guests.rs',
  ],
  proof: [
    'apps/customer/src/next/ui/rooms/shop/shop.test.tsx',
    'apps/customer/src/next/ui/rooms/pay/shop-pay.test.tsx',
    'crates/svc-bank/tests/new_guests_db.rs',
  ],
} satisfies Feature;
