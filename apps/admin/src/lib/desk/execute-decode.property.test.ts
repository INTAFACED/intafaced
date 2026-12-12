import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeFreezeExecute } from './execute-decode';

const CATCH_ALL = 'ledger.operator_request_failed';
const NOTHING_CHANGED = /nothing (?:was )?changed/i;

const catchAllAnswer = fc.record({
  status: fc.integer({ min: 400, max: 599 }),
  message: fc.option(fc.constantFrom('bus down', 'outbox publish failed', 'connection reset', 'internal error', ''), { nil: undefined }),
  extra: fc.dictionary(
    fc.constantFrom('requestId', 'retryable', 'at'),
    fc.oneof(fc.string({ maxLength: 12 }), fc.boolean(), fc.integer()),
    { maxKeys: 2 },
  ),
  frozen: fc.boolean(),
});

describe('the freeze desk on the ledger catch-all answer (#9835)', () => {
  // Catches: a decode change that maps the ledger's catch-all to "nothing changed" (for one status or message), so an
  // operator re-runs a freeze that already committed; the body is untyped JSON, and the example test pins one 400 answer.
  it('never says nothing changed: the outcome stays unknown and its words claim no outcome', () => {
    fc.assert(
      fc.property(catchAllAnswer, ({ status, message, extra, frozen }) => {
        const body = { ...extra, ...(message === undefined ? {} : { message }), code: CATCH_ALL };
        const r = decodeFreezeExecute({ reached: true, status, body }, frozen);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.refusal.code).toBe(CATCH_ALL);
        expect(r.refusal.changed).toBe('unknown');
        for (const words of [r.refusal.title, r.refusal.body, r.refusal.next]) expect(words).not.toMatch(NOTHING_CHANGED);
      }),
      { includeErrorInReport: true },
    );
  });
});
