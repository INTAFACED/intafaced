import { DEFAULT_LADDER, perpInstrument, TEST_ISOLATED_LIQUIDATION } from './shared.js';

export default perpInstrument('XLIQ', { liquidation: TEST_ISOLATED_LIQUIDATION }, DEFAULT_LADDER);
