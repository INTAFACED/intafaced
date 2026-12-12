import { describe, expect, it } from 'vitest';
import {
  QUANT_STUDIO_HONEST_GAPS,
  quantStudioMountVsTrackerBoardCard,
  quantStudioTrackerBackendDoneBarMet,
} from './quant-studio-mount-vs-tracker.js';

describe('quant.studio tracker status pin', () => {
  it('contract boundary + visual builder shipped; sandbox escape remains an honest gap', () => {
    expect(quantStudioTrackerBackendDoneBarMet()).toBe(true);
    expect(QUANT_STUDIO_HONEST_GAPS).toHaveLength(1);
    expect(quantStudioMountVsTrackerBoardCard().gaps).toBe(1);
  });
});
