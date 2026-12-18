import { describe, expect, it } from 'vitest';
import { loadArtifact } from '../chain/artifacts.js';

describe('S-L5 treasury yield — licence refuse-closed', () => {
  it('ABI has no admin licence switch', () => {
    const names = loadArtifact('TreasuryYieldVault')
      .abi.filter((item) => item.type === 'function')
      .map((item) => item.name)
      .sort();
    expect(names).toContain('deposit');
    expect(names).toContain('withdraw');
    expect(names).not.toContain('setLicence');
    expect(names).not.toContain('setAdmin');
  });
});
