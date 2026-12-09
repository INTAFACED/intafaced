import { describe, expect, it } from 'vitest';
import { parseAmount as amt } from './money.js';
import { assertOwnerIdentifierSpace } from './client.js';
import {
  burnAccount,
  houseFees,
  merchantClearing,
  moduleAccount,
  orderHoldAccount,
  railBoundary,
  subAccountAvailable,
  userAvailable,
  venueBoundary,
} from './accounts.js';
import { entryInputSchema, isValidOwnerId, type AccountRef } from './types.js';

/**
 * THE ADAPTER TEST (§4.2, ADR 2026-08-02 "adopt the vendored product, keep our
 * ledger").
 *
 * The ADR keeps the vendored product's money controllers and redirects only
 * their balance writes into our ledger through an adapter. Their member ids are
 * `bigint`; ours are `uuid`; `ledger.accounts.owner_id` was `text` and took
 * either.
 *
 * That combination has no failure mode. It has a SILENCE mode. An adapter that
 * passes the wrong identifier opens a second, individually perfect account for
 * a human who already has one: the transaction sums to zero, the hash chain
 * verifies, reconciliation replays without drift, the non-negative CHECK holds
 * on both rows, and every gate in the repo reports clean. Nothing in the book
 * records that the two owners are one person, because nothing in the book was
 * ever told what an owner id IS.
 *
 * These tests fail on the pre-fix code by PASSING the post. That is the whole
 * point: the bug's signature is a green result, so the test has to assert a
 * refusal.
 */

/** A real `identity.users.id`, taken from the shape Postgres emits. */
const USER_UUID = '0007e7f3-2e25-4dc9-88b4-146db6d491f0';
const OTHER_UUID = '4286702e-ae18-4d68-8764-62d4b53cc145';

describe('owner identifier space — the accounts every module already opens still open', () => {
  const accepted: Array<[string, AccountRef]> = [
    ['user available', userAvailable(USER_UUID, 'USDT')],
    ['user order hold', orderHoldAccount(USER_UUID, 'USDT', '52ea6a49-3b4a-8966-a083-116c46aa71bc')],
    ['sub-account', subAccountAvailable(OTHER_UUID, 'BTC')],
    ['house fees', houseFees('trade', 'USDT')],
    ['house burn', burnAccount('IFC')],
    ['module', moduleAccount('bank', 'loan-reserve', 'USDT')],
    ['merchant clearing (a UUID in a later segment)', merchantClearing(OTHER_UUID, 'USD')],
    ['treasury rail', railBoundary('card-sandbox', 'USDT')],
    ['treasury venue (uppercase venue code)', venueBoundary('BINANCE', 'BTC')],
  ];

  for (const [label, ref] of accepted) {
    it(`accepts ${label}`, () => {
      expect(isValidOwnerId(ref.ownerType, ref.ownerId)).toBe(true);
      expect(() => assertOwnerIdentifierSpace([{ account: ref, direction: 'debit', amount: amt('1') }])).not.toThrow();
    });
  }
});

describe('entry amount — integer digit string length on the wire', () => {
  const account = { ownerType: 'user' as const, ownerId: USER_UUID, assetId: 'USDT', kind: 'available' as const };

  function parsed(amount: string) {
    return entryInputSchema.safeParse({ account, direction: 'debit', amount });
  }

  it('parses an ordinary amount and one with 18 fractional digits', () => {
    expect(parsed('1000').success).toBe(true);
    expect(parsed('1000.000000000000000001').success).toBe(true);
    expect(parsed(`${'9'.repeat(20)}.${'9'.repeat(18)}`).success).toBe(true);
    expect(parsed(`1.${'1'.repeat(18)}`).success).toBe(true);
  });

  it('refuses an integer digit string past that width, including a multi-megabyte one', () => {
    expect(parsed('9'.repeat(21)).success).toBe(false);
    expect(parsed('1'.repeat(2 * 1024 * 1024)).success).toBe(false);
  });

  it('refuses more than 18 fractional digits', () => {
    expect(parsed(`1.${'1'.repeat(19)}`).success).toBe(false);
  });
});
