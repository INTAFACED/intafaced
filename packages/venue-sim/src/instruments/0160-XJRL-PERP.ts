import { DEFAULT_LADDER, perpInstrument, TEST_FUNDING_SETTLES } from './shared.js';

export default perpInstrument('XJRL', { triggerSources: ['mark'], funding: TEST_FUNDING_SETTLES }, DEFAULT_LADDER);
