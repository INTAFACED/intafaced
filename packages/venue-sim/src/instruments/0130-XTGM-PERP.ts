import { parseAmount } from '@intafaced/ledger-client/money';
import { DEFAULT_LADDER, perpInstrument, TEST_ISOLATED_LIQUIDATION } from './shared.js';

export default perpInstrument(
  'XTGM',
  { maxLeverageBps: 200_000, maintenanceMarginRate: parseAmount('0.025'), liquidation: TEST_ISOLATED_LIQUIDATION },
  DEFAULT_LADDER,
);
