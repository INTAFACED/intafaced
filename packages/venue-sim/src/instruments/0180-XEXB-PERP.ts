import { DEFAULT_LADDER, perpInstrument } from './shared.js';

export default perpInstrument('XEXB', { maxLeverageBps: 200_000, triggerSources: ['mark'] }, DEFAULT_LADDER);
