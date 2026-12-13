import { describe, expect, it } from 'vitest';
import { LedgerError, stampPostAttempts } from '@intafaced/ledger-client';
import { closeHoldFailureAction } from './close-position.js';

describe('S03 flatten hold', () => {
  const refusal = (code: string, attempts = 1): LedgerError => {
    const err = new LedgerError(code, code);
    stampPostAttempts(err, attempts);
    return err;
  };

  it('a caller-binding refusal, raised before the key is read, stays in recovery, as does an unsent post', () => {
    expect(closeHoldFailureAction(refusal('ledger.caller_unbound'))).toBe('keep_recovery');
    expect(closeHoldFailureAction(refusal('ledger.caller_forbidden'))).toBe('keep_recovery');
    expect(closeHoldFailureAction(new LedgerError('lost reply', 'ledger.timeout'))).toBe('keep_recovery');
    const neverSent = Object.assign(new Error('never sent'), { cause: { code: 'ECONNREFUSED' } });
    stampPostAttempts(neverSent, 1);
    expect(closeHoldFailureAction(neverSent)).toBe('keep_recovery');
  });
});
