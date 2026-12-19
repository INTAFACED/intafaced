import { parseAmount } from '@intafaced/ledger-client/money';
import { HIP3_FEES, perpInstrument } from './shared.js';

export default perpInstrument(
  'XAU',
  {
    ...HIP3_FEES,
    tickSize: parseAmount('0.1'),
    lotSize: parseAmount('0.01'),
    maintenanceMarginRate: parseAmount('0.01'),
    markPrice: parseAmount('2650'),
    maxOrderNotional: parseAmount('10000000'),
    listedBy: { kind: 'hip3', name: 'TEST gold deployer' },
    oracleRule: "TEST oracle: one XAU/USD price, set by the simulator's TEST control; it reads no outside gold price.",
    markRule: 'The mark price is the oracle price; fills do not move it.',
    tradingHours: '24/7, no close',
    oracle: {
      staleRule: 'While the oracle is stale the mark holds at the last oracle price and only reduce-only orders are taken.',
    },
  },
  { mid: parseAmount('2650'), step: parseAmount('0.5') },
);
