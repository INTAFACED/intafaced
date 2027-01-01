import type { Feature } from '../../feature';
export default {
  name: 'Spread orders',
  called: ['TWAP', 'spread over time', 'spread an order over time', 'order in pieces', 'algo', 'algo order', 'large order'],
  for: 'Works a large order in small parts so that it moves the market less.',
  never: [
    'The parts together never come to more than was confirmed.',
    'A part without an answer is found out before the next one goes.',
    'A full exit stops the spread, a partial one doesn’t. Stopping leaves fills and their stop.',
    'No protected part fills without its stop: one for all, or its own (spreadStopsByPiece).',
  ],
  note: 'Goes on with the browser closed. Forms say slippage above the fee.',
  reads: ['price', 'balance', 'permission', 'protection'],
  changes: ['position', 'order'],
  on: {
    desktop: 'apps/customer/src/next/ui/desk/parts/Ticket.tsx#SpreadField',
    phone: 'apps/customer/src/next/ui/phone/forms.tsx#SpreadField',
  },
  code: [
    'apps/customer/src/next/base/SpreadOrder.tsx#SpreadField',
    'apps/customer/src/next/live/orders/spreads.ts#spreads',
    'apps/customer/src/next/ui/columns/spread.tsx#useSlips',
    'services/svc-trade/src/venue/venue-algo.ts#startSpread',
    'services/svc-trade/src/venue/spread.ts#spreadPlan',
    'packages/venue-practice/src/venue.ts#spreadPiece',
  ],
  marks: ['spreadSize', 'spreadStopsByPiece', 'TRADE_SPREAD_START', 'SpreadRows', 'startSpread', 'VenueAlgo'],
  proof: [
    'apps/customer/src/next/live/orders/spread.test.ts',
    'services/svc-trade/src/venue/spread.test.ts',
    'services/svc-trade/src/venue/venue-algo.test.ts',
    'packages/venue-practice/src/spread-stop.test.ts',
    'services/svc-trade/src/venue/spread-by-piece.test.ts',
    'apps/customer/tests/real-app/next-hl-exits-venue.pw.mjs',
  ],
} satisfies Feature;
