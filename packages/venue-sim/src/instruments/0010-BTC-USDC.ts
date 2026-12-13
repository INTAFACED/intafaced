import { parseAmount } from '@intafaced/ledger-client/money';
import { spotInstrument } from './shared.js';

export default spotInstrument(
  'BTC',
  { tickSize: parseAmount('1'), lotSize: parseAmount('0.0001') },
  { mid: parseAmount('60000'), step: parseAmount('10') },
);
