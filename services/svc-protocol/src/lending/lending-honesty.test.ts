import { describe, expect, it } from 'vitest';
import { loadArtifact } from '../chain/artifacts.js';

function abiFnNames(name: 'IsolatedLendingMarket' | 'FailClosedOracle'): string[] {
  const names: string[] = [];
  for (const item of loadArtifact(name).abi) {
    if (item.type === 'function') names.push(item.name);
  }
  return names.sort();
}

describe('S-A4 honesty · no invent rates / no AMM oracle', () => {
  it('rate curve params are immutable constructor inputs — no setRate admin surface', () => {
    const names = abiFnNames('IsolatedLendingMarket');
    for (const forbidden of ['setRate', 'setBaseRate', 'setOracle', 'setLtv', 'pause', 'setAdmin']) {
      expect(names, `mutable risk surface leaked: ${forbidden}`).not.toContain(forbidden);
    }
    for (const required of ['baseRateBps', 'slope1Bps', 'slope2Bps', 'kinkBps', 'maxLtvBps', 'closeFactorBps']) {
      expect(names).toContain(required);
    }
  });

  it('oracle ABI has report + getMark only for marks — no setPrice god-mode', () => {
    const names = abiFnNames('FailClosedOracle');
    expect(names).toContain('report');
    expect(names).toContain('getMark');
    expect(names).not.toContain('setPrice');
    expect(names).not.toContain('forceMark');
  });
});
