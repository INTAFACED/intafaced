import { describe, expect, it } from 'vitest';
import { representationFromSetting } from './representation.js';

const SENTENCE = 'I am not located in, or acting for anyone in, a region where this service is not available.';

describe('the declaration a wallet signs before its first payment', () => {
  // Catches: the beta's sentence, which no lawyer has seen, in front of real customers. It reads like a finished one, so only its version tells.
  it.each(['draft-2', 'DRAFT-3', 'TEST-1', ' draft-2'])('refuses to start outside a test stack with version %s', (version) => {
    for (const env of ['prod', 'staging', 'production', '', undefined])
      expect(() => representationFromSetting(version, SENTENCE, env)).toThrow(/Refusing to boot/);
    for (const env of ['dev', 'test'])
      expect(representationFromSetting(version, SENTENCE, env)).toEqual({ version: version.trim(), text: SENTENCE });
  });
  it('is not set while the version or the sentence is blank', () => {
    expect(representationFromSetting('draft-2', ' ', 'prod')).toBeNull();
    expect(representationFromSetting(undefined, SENTENCE, 'prod')).toBeNull();
  });
});
