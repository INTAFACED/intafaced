import { describe, expect, it } from 'vitest';
import { IDENTITY_GROUNDING_UNWIRED } from './identity-grounding-honesty.js';
import { describeSupportDeskPolicy } from './desk-policy.js';

describe('describeSupportDeskPolicy — ops.support honesty door', () => {
  it('names identity_grounding_unwired when S2S secret is blank', () => {
    const policy = describeSupportDeskPolicy('');
    expect(policy.identityGrounding).toEqual({ status: 'absent', code: IDENTITY_GROUNDING_UNWIRED });
  });
});
