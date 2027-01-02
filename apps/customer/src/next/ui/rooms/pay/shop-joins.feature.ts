import type { Feature } from '../../../feature';

export default {
  name: 'A shop joins while you wait',
  called: ['shop that isn’t here', 'bring a shop', 'shop joins on the spot', 'a shop without an account'],
  for: 'Somebody stands in a shop that takes nothing of ours. Its owner opens an account from their phone and is paid.',
  rooms: ['my/pay', 'my/till'],
  never: [
    'The link sells nothing and moves nothing: the shop shows its own code, and the customer reads its name and price before paying.',
  ],
  note: 'The link only carries the price, which the shop can change.',
  reads: ['account'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/phone.tsx' },
  code: [
    'apps/customer/src/next/base/shop-joins.ts#shopJoins',
    'apps/customer/src/next/ui/rooms/pay/shop-joins.tsx#ShopJoins',
    'apps/customer/src/next/ui/rooms/till/counter.tsx#Counter',
  ],
  marks: ['shopJoinsLink', 'shopJoins'],
  proof: ['apps/customer/src/next/base/shop-joins.test.ts'],
} satisfies Feature;
