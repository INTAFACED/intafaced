import { parseAmount } from '@intafaced/ledger-client/money';
import { spotInstrument } from './shared.js';

export default spotInstrument('ETH', {
  tickSize: parseAmount('0.1'),
  lotSize: parseAmount('0.001'),
  maxOrderQty: parseAmount('500'),
  maxOrderNotional: parseAmount('2000000'),
});
