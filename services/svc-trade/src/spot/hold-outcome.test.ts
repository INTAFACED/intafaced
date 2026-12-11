import {
  InsufficientFundsError,
  InvalidEntryError,
  LedgerError,
  POST_IN_FLIGHT_BOUND_SECONDS,
  provesPostNotCommitted,
  recipes,
  stampPostAttempts,
} from '@intafaced/ledger-client';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { orderHoldIdempotencyKey } from './hold-outcome.js';
import { holdIdempotencyKeyOf, HOUSE_BUYBACK_USER_UUID } from './buyback-order.js';

describe('order hold unknown outcome', () => {
  it('reads the same idempotency key orderHold and buybackOrderHold post', () => {
    const orderId = '11111111-1111-4111-8111-111111111111';
    expect(orderHoldIdempotencyKey(orderId)).toBe(`order.hold:${orderId}`);
    expect(recipes.orderHold({ orderId, userId: orderId, assetId: 'USDT', amount: 1n }).idempotencyKey).toBe(
      orderHoldIdempotencyKey(orderId),
    );
    expect(holdIdempotencyKeyOf({ id: orderId, userId: orderId })).toBe(`order.hold:${orderId}`);
    expect(holdIdempotencyKeyOf({ id: orderId, userId: HOUSE_BUYBACK_USER_UUID })).toBe(`order.hold.buyback:${orderId}`);
    expect(recipes.buybackOrderHold({ orderId, quoteAsset: 'USDT', amount: 1n }).idempotencyKey).toBe(
      holdIdempotencyKeyOf({ id: orderId, userId: HOUSE_BUYBACK_USER_UUID }),
    );
  });

  // What deletes an order row after a failed hold post is `provesPostNotCommitted` (packages/ledger-client), the one
  // rule every money path reads; a single attempt is what the HTTP client stamps when it did not retry.
  const once = <E extends object>(err: E, attempts = 1): E => {
    stampPostAttempts(err, attempts);
    return err;
  };

  it('a named ledger refusal of the only attempt proves the hold absent; a lost connection, a retry or a door code does not', () => {
    expect(provesPostNotCommitted(once(new InsufficientFundsError('acct', 'USDT', '2', '1')))).toBe(true);
    expect(provesPostNotCommitted(once(new InvalidEntryError('bad')))).toBe(true);
    expect(provesPostNotCommitted(once(new LedgerError('book is frozen', 'ledger.frozen')))).toBe(true);
    // a refusal on the LAST of several attempts, and a code the door raises before the key is read, prove nothing.
    expect(provesPostNotCommitted(once(new InsufficientFundsError('acct', 'USDT', '2', '1'), 2))).toBe(false);
    expect(provesPostNotCommitted(once(new LedgerError('rotated', 'ledger.unauthenticated')))).toBe(false);
    expect(provesPostNotCommitted(once(new LedgerError('key required', 'ledger.caller_unbound')))).toBe(false);
    expect(provesPostNotCommitted(once(new LedgerError('not granted', 'ledger.caller_forbidden')))).toBe(false);
    expect(provesPostNotCommitted(once(Object.assign(new Error('connect ECONNRESET'), { code: 'ECONNRESET' })))).toBe(false);
    expect(provesPostNotCommitted(once(new Error('timeout')))).toBe(false);
    expect(provesPostNotCommitted(once(new DOMException('The operation was aborted due to timeout', 'TimeoutError')))).toBe(false);
    expect(provesPostNotCommitted(once(new LedgerError('ledger 500', 'ledger.internal')))).toBe(false);
    expect(provesPostNotCommitted(once(Object.assign(new Error('socket hang up'), { code: 'UND_ERR_SOCKET' })))).toBe(false);
  });

  it('a connect failure on cause of the only attempt is never sent; after a retry, or a reset, it is unknown', () => {
    const wrap = (code: string, depth: number) => {
      let err: Error = Object.assign(new Error(code), { code });
      for (let i = 0; i < depth; i++) err = Object.assign(new Error('fetch failed'), { cause: err });
      return err;
    };
    expect(provesPostNotCommitted(once(wrap('ECONNREFUSED', 1)))).toBe(true);
    expect(provesPostNotCommitted(once(wrap('ENOTFOUND', 1)))).toBe(true);
    expect(provesPostNotCommitted(once(wrap('EAI_AGAIN', 2)))).toBe(true);
    expect(provesPostNotCommitted(once(wrap('ECONNREFUSED', 3)))).toBe(true);
    expect(provesPostNotCommitted(once(wrap('ECONNREFUSED', 4)))).toBe(false);
    // the same refused connect on a retried post may follow an attempt that is still queued at the ledger.
    expect(provesPostNotCommitted(once(wrap('ECONNREFUSED', 1), 2))).toBe(false);
    expect(provesPostNotCommitted(once(wrap('ECONNRESET', 1)))).toBe(false);
    expect(provesPostNotCommitted(once(Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' })))).toBe(false);
    expect(POST_IN_FLIGHT_BOUND_SECONDS).toBe(7 * 60);
  });

  it('adds hold_unknown without dropping an enum value in the same statement', () => {
    const file = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle', '0051_order_hold_unknown.sql'), 'utf8');
    expect(file).toContain("ADD VALUE IF NOT EXISTS 'hold_unknown'");
    expect(file).not.toMatch(/UPDATE[\s\S]*hold_unknown/);
  });
});
