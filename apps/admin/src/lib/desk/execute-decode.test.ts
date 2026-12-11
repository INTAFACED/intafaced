import { describe, expect, it } from 'vitest';
import { decodeFreezeExecute } from './execute-decode';



describe('the ledger’s answer to an approved freeze or unfreeze', () => {
  const record = (frozen: boolean) => ({
    frozen,
    reason: frozen ? 'reconciliation mismatch' : null,
    actor: 'op',
    changedAt: '2026-10-17T03:00:00.000Z',
  });
  it('leaves a ledger freeze unresolved when the outbox publish fails after commit', () => {
    expect(
      decodeFreezeExecute({ reached: true, status: 400, body: { message: 'bus down', code: 'ledger.operator_request_failed' } }, true),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'ledger.operator_request_failed', changed: 'unknown' },
    });
  });
});
