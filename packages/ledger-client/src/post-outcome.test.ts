import { describe, expect, it } from 'vitest';
import { InsufficientFundsError, InvalidEntryError, LedgerError, OwnerIdentitySpaceError } from './types.js';
import { rehydrateLedgerHttpError } from './http-errors.js';
import { IDEMPOTENCY_CONFLICT_CODE } from './client.js';
import {
  DEFINITE_POST_REFUSAL_CODES,
  POST_IN_FLIGHT_BOUND_SECONDS,
  classifyPostOutcome,
  provesPostNotCommitted,
  refusedWith,
  stampPostAttempts,
} from './post-outcome.js';

const withCause = (code: string, depth = 1): Error => {
  let inner: unknown = Object.assign(new Error('socket'), { code });
  for (let i = 1; i < depth; i++) inner = new Error('wrapper', { cause: inner });
  return new Error('fetch failed', { cause: inner });
};

describe('classifyPostOutcome', () => {
  it('a named ledger refusal proves nothing committed', () => {
    for (const code of DEFINITE_POST_REFUSAL_CODES) {
      expect(classifyPostOutcome(new LedgerError('refused', code))).toBe('refused');
    }
    expect(classifyPostOutcome(new InsufficientFundsError('acct', 'USDT', '5' as never, '1' as never))).toBe('refused');
    expect(classifyPostOutcome(new InvalidEntryError('bad'))).toBe('refused');
    expect(classifyPostOutcome(new OwnerIdentitySpaceError('user', 'x'))).toBe('refused');
  });

  it('a reused key with a different body proves the key already committed, so it is never a refusal', () => {
    expect(DEFINITE_POST_REFUSAL_CODES.has(IDEMPOTENCY_CONFLICT_CODE)).toBe(false);
    expect(classifyPostOutcome(new LedgerError('conflict', IDEMPOTENCY_CONFLICT_CODE))).toBe('unknown');
  });

  it('codes raised by the HTTP door before the key is looked up are unknown, not refusals', () => {
    for (const code of ['ledger.unauthenticated', 'ledger.recipe_required', 'ledger.freeze_attributed']) {
      expect(DEFINITE_POST_REFUSAL_CODES.has(code)).toBe(false);
      expect(classifyPostOutcome(new LedgerError('x', code))).toBe('unknown');
    }
  });

  it('a connect failure that happened before any byte was sent is unsent only for a single-attempt caller', () => {
    const once = { singleAttempt: true };
    for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']) {
      expect(classifyPostOutcome(withCause(code), once)).toBe('unsent');
      expect(classifyPostOutcome(withCause(code, 3), once)).toBe('unsent');
    }
    expect(classifyPostOutcome(withCause('ECONNREFUSED', 4), once)).toBe('unknown');
    const stamped = withCause('ECONNREFUSED');
    stampPostAttempts(stamped, 1);
    expect(classifyPostOutcome(stamped)).toBe('unsent');
  });

  it('a retrying client only reports its last attempt, so a connect failure is never proof there', () => {
    // Attempt 0 may have committed before the ledger restarted; attempts 1 and 2 then failed to connect.
    for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']) {
      expect(classifyPostOutcome(withCause(code))).toBe('unknown');
      const retried = withCause(code);
      stampPostAttempts(retried, 3);
      expect(classifyPostOutcome(retried)).toBe('unknown');
      expect(provesPostNotCommitted(retried)).toBe(false);
    }
  });

  it('a code on the error itself is not proof the request was never sent', () => {
    expect(classifyPostOutcome(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), { singleAttempt: true })).toBe('unknown');
  });

  it('a reset, a hang up, a timeout, a 5xx and anything untyped stay unknown', () => {
    for (const code of ['ECONNRESET', 'UND_ERR_SOCKET', 'ETIMEDOUT']) expect(classifyPostOutcome(withCause(code))).toBe('unknown');
    expect(classifyPostOutcome(new Error('socket hang up'))).toBe('unknown');
    expect(classifyPostOutcome(new LedgerError('boom', 'ledger.internal'))).toBe('unknown');
    expect(classifyPostOutcome(rehydrateLedgerHttpError('/trpc/post', 502, '<html>bad gateway</html>'))).toBe('unknown');
    for (const odd of [null, undefined, 'x', 42, {}]) expect(classifyPostOutcome(odd)).toBe('unknown');
  });

  it('classifies the error the HTTP client rebuilds from a ledger reply', () => {
    const body = (code: string) => JSON.stringify({ code, message: 'm' });
    expect(classifyPostOutcome(rehydrateLedgerHttpError('/trpc/post', 412, body('ledger.frozen')))).toBe('refused');
    expect(classifyPostOutcome(rehydrateLedgerHttpError('/trpc/post', 409, body(IDEMPOTENCY_CONFLICT_CODE)))).toBe('unknown');
  });

  it('provesPostNotCommitted: a refusal or a failed connect on the only attempt frees the claim', () => {
    const once = { singleAttempt: true };
    expect(provesPostNotCommitted(new LedgerError('x', 'ledger.frozen'), once)).toBe(true);
    expect(provesPostNotCommitted(withCause('ENOTFOUND'), once)).toBe(true);
    const stamped = new LedgerError('x', 'ledger.insufficient_funds');
    stampPostAttempts(stamped, 1);
    expect(provesPostNotCommitted(stamped)).toBe(true);
    expect(provesPostNotCommitted(new LedgerError('x', IDEMPOTENCY_CONFLICT_CODE), once)).toBe(false);
    expect(provesPostNotCommitted(new Error('timeout'), once)).toBe(false);
  });

  it('provesPostNotCommitted: a refusal or failed connect from a retried or uncounted call never frees the claim', () => {
    const retried = new LedgerError('x', 'ledger.insufficient_funds');
    stampPostAttempts(retried, 2);
    expect(provesPostNotCommitted(retried)).toBe(false);
    const connect = withCause('ECONNREFUSED');
    stampPostAttempts(connect, 3);
    expect(provesPostNotCommitted(connect)).toBe(false);
    // An error with no count is treated as possibly retried.
    expect(provesPostNotCommitted(new LedgerError('x', 'ledger.frozen'))).toBe(false);
  });

  it('the in-flight bound is seven minutes', () => {
    expect(POST_IN_FLIGHT_BOUND_SECONDS).toBe(420);
  });
});

describe('refusedWith', () => {
  const refused = (code: string, attempts: number): LedgerError => {
    const err = new LedgerError('refused', code);
    stampPostAttempts(err, attempts);
    return err;
  };

  it('a single attempt refused with a named code is that refusal', () => {
    expect(refusedWith(refused('ledger.insufficient_funds', 1), ['ledger.insufficient_funds'])).toBe(true);
    expect(refusedWith(refused('ledger.frozen', 1), ['ledger.insufficient_funds', 'ledger.frozen'])).toBe(true);
  });

  it('a retried post refused with the code proves nothing: an earlier attempt may still book', () => {
    expect(refusedWith(refused('ledger.insufficient_funds', 2), ['ledger.insufficient_funds'])).toBe(false);
  });

  it('an uncounted refusal proves nothing unless the caller vouches for a single attempt', () => {
    const err = new LedgerError('refused', 'ledger.insufficient_funds');
    expect(refusedWith(err, ['ledger.insufficient_funds'])).toBe(false);
    expect(refusedWith(err, ['ledger.insufficient_funds'], { singleAttempt: true })).toBe(true);
  });

  it('a stamped count of two wins over a caller vouching for a single attempt', () => {
    expect(refusedWith(refused('ledger.frozen', 2), ['ledger.frozen'], { singleAttempt: true })).toBe(false);
    expect(provesPostNotCommitted(refused('ledger.frozen', 2), { singleAttempt: true })).toBe(false);
  });

  it('another code, a door code raised before the key is read, or a plain error is not the refusal asked about', () => {
    expect(refusedWith(refused('ledger.frozen', 1), ['ledger.insufficient_funds'])).toBe(false);
    expect(refusedWith(refused('ledger.unauthenticated', 1), ['ledger.insufficient_funds'])).toBe(false);
    expect(refusedWith(new Error('timeout'), ['ledger.insufficient_funds'], { singleAttempt: true })).toBe(false);
  });
});
