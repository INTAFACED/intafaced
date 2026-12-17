import { describe, expect, it } from 'vitest';
import { InsufficientFundsError, LedgerError } from './types.js';
import { rehydrateLedgerHttpError } from './http-errors.js';

describe('rehydrateLedgerHttpError', () => {
  it.each([
    ['ledger.owner_identity_space', 400],
    ['ledger.unauthenticated', 401],
    ['ledger.invalid_entry', 400],
    ['ledger.unbalanced', 500],
    ['ledger.uninitialised', 500],
  ])('carries %s across the wire as a code', (code, status) => {
    const err = rehydrateLedgerHttpError('/trpc/post', status, JSON.stringify({ message: 'refused', code }));
    expect(err).toBeInstanceOf(LedgerError);
    expect((err as LedgerError).code).toBe(code);
  });

  it('keeps a different structured code when the body matches the insufficient-funds sentence', () => {
    const err = rehydrateLedgerHttpError(
      '/trpc/post',
      400,
      JSON.stringify({
        message: 'Insufficient USDT: requested 10, available 3',
        code: 'ledger.owner_identity_space',
        accountId: 'acct-1',
        assetId: 'USDT',
        requested: '10',
        availableBalance: '3',
      }),
    );
    expect(err).toBeInstanceOf(LedgerError);
    expect(err).not.toBeInstanceOf(InsufficientFundsError);
    expect((err as LedgerError).code).toBe('ledger.owner_identity_space');
    expect(err.message).toBe('Insufficient USDT: requested 10, available 3');
    expect(err).not.toHaveProperty('requested');
    expect(err).not.toHaveProperty('availableBalance');
  });
});
