import { describe, expect, it } from 'vitest';
import { InsufficientFundsError, LedgerError } from './types.js';
import { rehydrateLedgerHttpError } from './http-errors.js';

describe('rehydrateLedgerHttpError', () => {
  it('rebuilds InsufficientFundsError from structured body', () => {
    const err = rehydrateLedgerHttpError(
      '/trpc/post',
      400,
      JSON.stringify({
        message: 'Insufficient USDT: requested 10, available 0',
        code: 'ledger.insufficient_funds',
        accountId: 'acct-1',
        assetId: 'USDT',
        requested: '10',
        availableBalance: '0',
      }),
    );
    expect(err).toBeInstanceOf(InsufficientFundsError);
    expect((err as InsufficientFundsError).assetId).toBe('USDT');
    expect((err as InsufficientFundsError).requested).toBe('10');
    expect((err as InsufficientFundsError).availableBalance).toBe('0');
  });

  it('keeps a sent availableBalance of 0 (that is not an omitted field)', () => {
    const err = rehydrateLedgerHttpError(
      '/trpc/post',
      400,
      JSON.stringify({
        message: 'insufficient funds',
        code: 'ledger.insufficient_funds',
        accountId: 'acct-1',
        assetId: 'USDT',
        requested: '10',
        availableBalance: '0',
      }),
    );
    expect(err).toBeInstanceOf(InsufficientFundsError);
    expect((err as InsufficientFundsError).requested).toBe('10');
    expect((err as InsufficientFundsError).availableBalance).toBe('0');
  });

  it('keeps ledger.frozen a LedgerError, so a halt is not filed as an unknown failure', () => {
    const err = rehydrateLedgerHttpError(
      '/trpc/post',
      412,
      JSON.stringify({ message: 'Ledger posting is frozen: reconciliation mismatch', code: 'ledger.frozen' }),
    );

    expect(err).toBeInstanceOf(LedgerError);
    expect((err as LedgerError).code).toBe('ledger.frozen');
    expect(err.message).toBe('Ledger posting is frozen: reconciliation mismatch');
  });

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

  it('does not fabricate subclass fields it was never sent', () => {
    const err = rehydrateLedgerHttpError('/trpc/post', 500, JSON.stringify({ message: 'off by 1', code: 'ledger.unbalanced' }));
    expect(err).toBeInstanceOf(LedgerError);
    expect(err).not.toHaveProperty('perAsset');
  });

  it('leaves a response with no code at all as a plain Error', () => {
    const err = rehydrateLedgerHttpError('/trpc/post', 500, '{"message":"boom"}');
    expect(err).not.toBeInstanceOf(LedgerError);
    expect(err.message).toMatch(/svc-ledger/);
  });

  it('leaves an unparseable body as a plain Error', () => {
    const err = rehydrateLedgerHttpError('/trpc/post', 502, '<html>Bad Gateway</html>');
    expect(err).not.toBeInstanceOf(LedgerError);
    expect(err.message).toMatch(/502/);
  });

  it('still recognises insufficient funds from the message alone', () => {
    const err = rehydrateLedgerHttpError('/trpc/post', 400, JSON.stringify({ message: 'Insufficient BTC: requested 2, available 1' }));
    expect(err).toBeInstanceOf(InsufficientFundsError);
    expect((err as InsufficientFundsError).assetId).toBe('BTC');
    expect((err as InsufficientFundsError).requested).toBe('2');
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

  it('does not invent 0 when insufficient-funds JSON omits requested and availableBalance', () => {
    const err = rehydrateLedgerHttpError(
      '/trpc/post',
      400,
      JSON.stringify({
        message: 'insufficient funds',
        code: 'ledger.insufficient_funds',
        accountId: 'acct-1',
        assetId: 'USDT',
      }),
    );
    expect(err).toBeInstanceOf(LedgerError);
    expect(err).not.toBeInstanceOf(InsufficientFundsError);
    expect((err as LedgerError).code).toBe('ledger.insufficient_funds');
    expect(err).not.toHaveProperty('requested');
    expect(err).not.toHaveProperty('availableBalance');
  });

  it('does not invent 0 when only one amount field is on the wire', () => {
    const err = rehydrateLedgerHttpError(
      '/trpc/post',
      400,
      JSON.stringify({
        message: 'insufficient funds',
        code: 'ledger.insufficient_funds',
        requested: '10',
      }),
    );
    expect(err).not.toBeInstanceOf(InsufficientFundsError);
    expect((err as LedgerError).code).toBe('ledger.insufficient_funds');
  });

  it('does not treat empty amount strings as 0', () => {
    const err = rehydrateLedgerHttpError(
      '/trpc/post',
      400,
      JSON.stringify({
        message: 'insufficient funds',
        code: 'ledger.insufficient_funds',
        requested: '',
        availableBalance: '  ',
      }),
    );
    expect(err).not.toBeInstanceOf(InsufficientFundsError);
    expect((err as LedgerError).code).toBe('ledger.insufficient_funds');
  });
});
