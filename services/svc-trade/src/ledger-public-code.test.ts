import { describe, expect, it } from 'vitest';
import { InsufficientFundsError, LedgerError, provesPostNotCommitted, stampPostAttempts } from '@intafaced/ledger-client';
import { FrozenBeforeEngineError, refusedBeforeEngine } from './ledger-public-code.js';

/** One rename of svc-ledger's posting freeze, by where it stopped the order, the same on every surface (DV-errors-02). */
describe('publicLedgerCode', () => {
  const frozen = () => new LedgerError('Ledger posting is frozen: TEST', 'ledger.frozen');

  it('the mark keeps the ledger error: same class, name, code and message, the original as cause', () => {
    const original = frozen();
    const marked = refusedBeforeEngine(original) as FrozenBeforeEngineError;
    expect(marked).toBeInstanceOf(FrozenBeforeEngineError);
    expect(marked).toBeInstanceOf(LedgerError);
    expect(marked).toMatchObject({ name: 'LedgerError', code: 'ledger.frozen', message: original.message });
    expect(marked.cause).toBe(original);
    // Internal decisions read it exactly as before: the mark keeps the attempt count the transport stamped.
    stampPostAttempts(original, 1);
    expect(provesPostNotCommitted(refusedBeforeEngine(original))).toBe(true);
    // Marking twice is one mark; anything that is not a posting freeze is left alone.
    expect(refusedBeforeEngine(marked)).toBe(marked);
    const funds = new InsufficientFundsError('a', 'USDT', '1', '0');
    expect(refusedBeforeEngine(funds)).toBe(funds);
    const other = new LedgerError('x', 'ledger.unbalanced');
    expect(refusedBeforeEngine(other)).toBe(other);
    const plain = new Error('socket hang up');
    expect(refusedBeforeEngine(plain)).toBe(plain);
  });
});
