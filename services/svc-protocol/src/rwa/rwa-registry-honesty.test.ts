import { describe, expect, it } from 'vitest';
import { loadArtifact } from '../chain/artifacts.js';

describe('S-G4 RWA registry — licence refuse-closed', () => {
  it('ABI has register/unlist and no admin licence switch', () => {
    const names = loadArtifact('RwaRegistry')
      .abi.filter((item) => item.type === 'function')
      .map((item) => item.name)
      .sort();
    expect(names).toContain('register');
    expect(names).toContain('unlist');
    expect(names).not.toContain('setLicence');
    expect(names).not.toContain('setAdmin');
    expect(names).not.toContain('pause');
    expect(names).not.toContain('upgradeTo');
  });
});
