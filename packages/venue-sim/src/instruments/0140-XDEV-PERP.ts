import { parseAmount } from '@intafaced/ledger-client/money';
import { perpInstrument, TEST_FUNDING_SETTLES, TEST_ISOLATED_LIQUIDATION } from './shared.js';

export default perpInstrument('XDEV', {
  openInterestCap: null,
  funding: TEST_FUNDING_SETTLES,
  priceBandBps: parseAmount('500'),
  liquidation: TEST_ISOLATED_LIQUIDATION,
});
