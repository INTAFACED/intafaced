export default {
  name: 'Live prices and practice exchange',
  called: ['price feed', 'candles source', 'hyperliquid', 'venue', 'practice exchange', 'exchange adapter'],
  for: 'Reads prices, books and accounts from the exchange, and plays an exchange with real prices for practice.',
  never: ['The practice exchange answers like the real one, and never reaches it.', 'A late price is called late.'],
  changes: ['price', 'position', 'order', 'balance'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Markets.tsx', phone: 'apps/customer/src/next/ui/phone/coin.tsx' },
  code: [
    'packages/market-data/src',
    'packages/venue-hyperliquid/src',
    'packages/venue-practice/src',
    'services/svc-indexer/src',
    'apps/customer/src/next/live/market.ts',
  ],
  proof: ['packages/venue-practice/src/adds-up.property.test.ts', 'apps/customer/src/next/live/quotes.test.ts'],
};
