import { describe, expect, it } from 'vitest';
import { InsufficientFundsError, LedgerError } from './types.js';
import { rehydrateLedgerHttpError } from './http-errors.js';

describe('rehydrateLedgerHttpError', () => {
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
