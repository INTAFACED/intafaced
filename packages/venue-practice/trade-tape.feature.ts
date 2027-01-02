export default {
  name: 'Record of trades',
  called: ['trade tape', 'seconds candles', 'buys and sells in a candle'],
  for: 'Candles of a few seconds, and how much was bought and sold at each price, from the real market’s own trades.',
  never: [
    'Time that wasn’t heard is a gap and never looks like a quiet market.',
    'Who bought and who sold is not kept.',
    'An order or a price never waits for it.',
    'It stays on its machine, out of the repository.',
  ],
  note: 'Asks the exchange for nothing. `beta-host.mjs status` says how it stands.',
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: [
    'packages/venue-practice/src/tape/tape.ts#TradeTape',
    'packages/venue-practice/src/tape/hour.ts#readHour',
    'packages/venue-practice/src/tape/candles.ts#tapeCandles',
  ],
  decides: ['tapeCandles'],
  proof: ['packages/venue-practice/src/tape/tape.test.ts', 'packages/market-reader/src/silent-stall.test.ts'],
};
