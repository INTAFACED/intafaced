import type { Feature } from '../../../feature';

export default {
  name: 'Market bar',
  called: ['open interest', 'market info', 'ticker', 'price', 'funding rate', 'market header', 'mark price'],
  for: 'Shows the market in front: price, mark, funding, the day’s change and volume.',
  never: ['Mark, last trade, bid and ask are different prices and are named.'],
  reads: ['price', 'position', 'selection'],
  panels: ['strip'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Markets.tsx', phone: 'apps/customer/src/next/ui/phone/coin.tsx' },
  code: ['apps/customer/src/next/ui/desk/parts/Markets.tsx', 'apps/customer/src/next/live/market.ts#quotes'],
  proof: ['apps/customer/src/next/live/quotes.test.ts'],
} satisfies Feature;
