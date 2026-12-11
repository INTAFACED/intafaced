import { describe, expect, it } from 'vitest';
import {
  OPTIONS_HONEST_GAPS,
  optionsMountVsTrackerBoardCard,
  optionsOwnerEnvComposeGapsClosed,
  optionsTrackerBackendDoneBarMet,
} from './options-mount-vs-tracker.js';

describe('trade.options tracker status pin', () => {
  it('P0-05 + D7 compose gaps closed; paper engine shipped; live settlement residual remains', () => {
    expect(optionsOwnerEnvComposeGapsClosed()).toBe(true);
    expect(OPTIONS_HONEST_GAPS).toEqual(['gap.live_options_settlement']);
    expect(optionsTrackerBackendDoneBarMet()).toBe(true);
    expect(optionsMountVsTrackerBoardCard().gaps).toBe(1);
  });
});
