import type { Feature } from '../../feature';
export default {
  name: 'Spread orders',
  called: ['TWAP', 'spread over time', 'order in pieces'],
  for: 'Buy or sell a perpetual in pieces, follow fills and pause or stop the rest.',
  never: [
    'One review creates one schedule. Every piece has its own permanent key. Only exchange fills count.',
    'Stopping leaves positions open. Say that incoming fills have no automatic stop.',
  ],
  note: 'INTAFACED places the pieces while the browser is closed. Each price limit starts from that piece’s own quote.',
  reads: ['price', 'permission', 'protection'],
  changes: ['position', 'order'],
  code: [
    'apps/customer/src/next/base/SpreadOrder.tsx#SpreadField',
    'apps/customer/src/next/live/orders/spreads.ts#spreads',
    'services/svc-trade/src/venue/venue-algo.ts#startSpread',
    'services/svc-trade/src/venue/spread.ts#spreadPlan',
  ],
  marks: ['spreadSize', 'TRADE_SPREAD_START', 'SpreadRows', 'startSpread'],
  proof: ['apps/customer/src/next/live/orders/spread.test.ts', 'services/svc-trade/src/venue/spread.test.ts'],
} satisfies Feature;
