import { parseAmount } from '@intafaced/ledger-client/money';
import { DEFAULT_LADDER, HIP3_FEES, perpInstrument } from './shared.js';

export default perpInstrument(
  'XSTD',
  {
    ...HIP3_FEES,
    contractSize: undefined,
    listedBy: { kind: 'hip3', name: 'TEST stock margin deployer' },
    oracleRule:
      "TEST price feed: one XSTD/USD price for a TEST stock, set by the simulator's TEST control; it reads no outside share price.",
    markRule: 'The mark price is the feed price; fills do not move it.',
    tradingHours: '24/7 on the venue.',
    oracle: {
      staleRule: 'While the feed is stale the mark holds at the last feed price and only reduce-only orders are taken.',
    },
    marginAccount: { name: 'TEST stock margin deployer margin', collateralAsset: 'USDC', marginMode: 'isolated' },
    openInterestCap: parseAmount('500'),
  },
  DEFAULT_LADDER,
);
