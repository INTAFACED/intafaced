import { describe, expect, it } from 'vitest';
import * as math from './index.js';

describe('money-math', () => {
  it('offers no recipe or ledger client', () => {
    for (const name of ['recipes', 'createHttpLedgerClient', 'MemoryLedger', 'ledgerPostWire']) {
      expect(Object.keys(math), name).not.toContain(name);
    }
  });
});
