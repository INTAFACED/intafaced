import { describe, expect, it } from 'vitest';
import { complianceQueueBusinessKey } from './ops-compliance-cases.js';

describe('compliance cases', () => {
  it('builds the queue business key from the name and version, never a clock', () => {
    expect(complianceQueueBusinessKey('high-risk', 3)).toBe('compliance:queue:high-risk:3');
  });
});
