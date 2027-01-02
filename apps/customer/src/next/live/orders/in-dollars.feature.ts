import type { Feature } from '../../feature';

export default {
  name: 'Dollars in another dollar coin',
  called: ['USDH', 'another dollar', 'dollar coin', 'collateral coin'],
  for: 'In a market that counts in USDH, say, people type and read real dollars, and the order goes out in that coin.',
  never: [
    'Never worth more, and never risks more, than the dollars that were typed.',
    'At no known rate a size in dollars is refused, and no figure is shown.',
    'The ticket and its review say the same dollars.',
  ],
  note: 'Typed dollars become the coin once, in `inCoin`. The largest order of one press is held against dollars too.',
  reads: ['price', 'balance', 'account'],
  changes: ['order'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Review.tsx', phone: 'apps/customer/src/next/ui/phone/sure.tsx' },
  code: ['apps/customer/src/next/live/orders/in-dollars.ts#inCoin', 'apps/customer/src/next/base/aside.ts#rateOf'],
  marks: ['previewInDollars', 'coinRate'],
  proof: ['apps/customer/src/next/live/orders/typed-dollars.test.ts', 'apps/customer/src/next/live/other-dollar.test.ts'],
} satisfies Feature;
