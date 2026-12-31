export default {
  name: 'Spread an order over time',
  called: ['twap', 'algo', 'algo order', 'large order'],
  for: 'Works a large order in small parts so that it moves the market less.',
  never: ['The parts together never come to more than was confirmed.', 'A part without an answer is found out before the next one goes.'],
  reads: ['price', 'balance', 'permission'],
  changes: ['order'],
  code: ['services/svc-trade/src/venue/venue-algo.ts'],
  marks: ['VenueAlgo'],
  proof: ['services/svc-trade/src/venue/venue-algo.test.ts'],
};
