import { DEFAULT_LADDER, perpInstrument, TEST_FUNDING_SETTLES, TEST_ISOLATED_LIQUIDATION, USDC_COLLATERAL } from './shared.js';

export default perpInstrument(
  'XBIL',
  { collateral: USDC_COLLATERAL, funding: TEST_FUNDING_SETTLES, liquidation: TEST_ISOLATED_LIQUIDATION },
  DEFAULT_LADDER,
);
