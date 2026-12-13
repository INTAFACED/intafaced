import { parseAmount } from '@intafaced/ledger-client/money';
import { DEFAULT_LADDER, perpInstrument, TEST_CROSS_LIQUIDATION } from './shared.js';

export default perpInstrument(
  'XCRS',
  { marginModes: ['cross'], maxLeverageBps: 200_000, maintenanceMarginRate: parseAmount('0.025'), liquidation: TEST_CROSS_LIQUIDATION },
  DEFAULT_LADDER,
);
