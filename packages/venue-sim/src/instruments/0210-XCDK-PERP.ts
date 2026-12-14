import { parseAmount } from '@intafaced/ledger-client/money';
import { DEFAULT_LADDER, perpInstrument } from './shared.js';

export default perpInstrument(
  'XCDK',
  { maxLeverageBps: 200_000, maintenanceMarginRate: parseAmount('0.025'), triggerSources: ['mark', 'last'] },
  DEFAULT_LADDER,
);
