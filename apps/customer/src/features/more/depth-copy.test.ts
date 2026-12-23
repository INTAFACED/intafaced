import { describe, expect, it } from 'vitest';
import { agentsCatalogueCopy } from './agents-catalogue-copy';
import { miningDepthCopy } from './mining-depth-copy';

const catalogs = {
  agents: agentsCatalogueCopy,
  mining: miningDepthCopy,
};

describe('More depth copy', () => {
  for (const [name, catalog] of Object.entries(catalogs)) {
    it(`${name} is fully written in Spanish and French`, () => {
      expect(catalog.coverage('es').missing).toEqual([]);
      expect(catalog.coverage('fr').missing).toEqual([]);
    });
  }
});
