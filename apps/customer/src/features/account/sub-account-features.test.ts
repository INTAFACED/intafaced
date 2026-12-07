import { describe, expect, it } from 'vitest';
import { subAccountFeaturesMessages } from './sub-account-features-copy';
import { FEATURES, FEATURE_REFUSAL_KEYS } from './sub-account-features';

describe('sub-account features', () => {
  it('has a sentence for every feature and every refusal the card can show', () => {
    for (const key of [...FEATURES.map((f) => `feature_${f}`), ...Object.values(FEATURE_REFUSAL_KEYS)]) {
      expect(Object.hasOwn(subAccountFeaturesMessages, key), key).toBe(true);
    }
  });
});
