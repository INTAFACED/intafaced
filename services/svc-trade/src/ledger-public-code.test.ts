import { describe, expect, it } from 'vitest';
import { InsufficientFundsError, LedgerError, provesPostNotCommitted, stampPostAttempts } from '@intafaced/ledger-client';
import { FrozenBeforeEngineError, refusedBeforeEngine } from './ledger-public-code.js';

describe('publicLedgerCode', () => {
  const frozen = () => new LedgerError('Ledger posting is frozen: TEST', 'ledger.frozen');


  it('the mark keeps the ledger error: same class, name, code and message, the original as cause', () => {
    const original = frozen();
    const marked = refusedBeforeEngine(original) as FrozenBeforeEngineError;
    expect(marked).toBeInstanceOf(FrozenBeforeEngineError);
    expect(marked).toBeInstanceOf(LedgerError);
    expect(marked).toMatchObject({ name: 'LedgerError', code: 'ledger.frozen', message: original.message });
    expect(marked.cause).toBe(original);
    stampPostAttempts(original, 1);
    expect(provesPostNotCommitted(refusedBeforeEngine(original))).toBe(true);
    expect(refusedBeforeEngine(marked)).toBe(marked);
    const funds = new InsufficientFundsError('a', 'USDT', '1', '0');
    expect(refusedBeforeEngine(funds)).toBe(funds);
    const other = new LedgerError('x', 'ledger.unbalanced');
    expect(refusedBeforeEngine(other)).toBe(other);
    const plain = new Error('socket hang up');
    expect(refusedBeforeEngine(plain)).toBe(plain);
  });


});
