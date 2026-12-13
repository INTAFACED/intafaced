import { parseAmount } from '@intafaced/ledger-client/money';
import { perpInstrument } from './shared.js';

export default perpInstrument(
  'BTC',
  {
    maxLeverageBps: 200_000,
    tickSize: parseAmount('1'),
    lotSize: parseAmount('0.0001'),
    maintenanceMarginRate: parseAmount('0.005'),
    markPrice: parseAmount('60000'),
    funding: { rate: parseAmount('0.0000125'), intervalSeconds: 3600 },
    maxOrderNotional: parseAmount('100000000'),
    oracle: undefined,
  },
  { mid: parseAmount('60000'), step: parseAmount('10') },
);
