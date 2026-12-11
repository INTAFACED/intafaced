import { describe, expect, it } from 'vitest';
import { decodeFreezeExecute } from './execute-decode';

describe('the ledger’s answer to an approved freeze or unfreeze', () => {
  it('leaves a ledger freeze unresolved when the outbox publish fails after commit', () => {
    expect(
      decodeFreezeExecute({ reached: true, status: 400, body: { message: 'bus down', code: 'ledger.operator_request_failed' } }, true),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'ledger.operator_request_failed', changed: 'unknown' },
    });
  });
});
