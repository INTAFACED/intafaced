import { parseAmount } from '@intafaced/ledger-client/money';
import { perpInstrument } from './shared.js';

export default perpInstrument(
  'ETH',
  {
    maxLeverageBps: 200_000,
    tickSize: parseAmount('0.1'),
    lotSize: parseAmount('0.001'),
    maintenanceMarginRate: parseAmount('0.005'),
    // As Hyperliquid does for every market: without its margin steps the app can't tell anybody to leave a trade alone.
    marginTiers: [{ fromNotional: parseAmount('0'), maxLeverageBps: 200_000, maintenanceRate: parseAmount('0.005') }],
    markPrice: parseAmount('3000'),
    maxOrderNotional: parseAmount('100000000'),
    triggerSources: ['mark', 'last'],
  },
  { mid: parseAmount('3000'), step: parseAmount('1') },
);
