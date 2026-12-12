import { describe, expect, it } from 'vitest';
import { decodeFreezeExecute } from './execute-decode';
import { explainRefusal } from '@/lib/refusal-copy';

describe('the ledger’s answer to an approved freeze or unfreeze', () => {
  it('an untyped 4xx is a definite refusal; a dropped connection is not known; an unconfigured console sent nothing', () => {
    expect(
      (
        decodeFreezeExecute(
          { reached: true, status: 409, body: { message: 'first reason stands', code: 'ledger.freeze_attributed' } },
          true,
        ) as { refusal: { changed: string } }
      ).refusal.changed,
    ).toBe('no');
    const dropped = decodeFreezeExecute({ reached: false, sent: true, detail: 'x' }, true);
    expect(!dropped.ok && dropped.refusal.changed).toBe('unknown');
    const unconfigured = decodeFreezeExecute(
      { reached: false, sent: false, detail: 'x', refusal: explainRefusal('admin.ledger_unconfigured', 503, false), status: 503 },
      true,
    );
    expect(!unconfigured.ok && unconfigured.refusal.changed).toBe('no');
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
