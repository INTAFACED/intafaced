import { describe, expect, it } from 'vitest';
import { parseAmount as amt } from '../money.js';
import {
  MERCHANT_RESERVE_UNSET_CODE,
  MerchantReserveUnsetError,
  merchantReserveHold,
  type MerchantReserveHoldInput,
} from './merchant-reserve.js';

const MERCHANT = '33333333-3333-4333-8333-333333333333';
const ASSET = 'USDT';
const WINDOW = '2026-12-01';
const TEST_TERMS = { rollingReserveBps: 1000, holdDays: 7 };
const SETTLED_AT = '2026-12-01T00:00:00.000Z';

const HOLD: MerchantReserveHoldInput = {
  merchantId: MERCHANT,
  assetId: ASSET,
  window: WINDOW,
  settledNet: amt('100'),
  terms: TEST_TERMS,
  settledAt: SETTLED_AT,
};

describe('merchant rolling reserve: refusals', () => {
  // Catches: a blank owner setting read as zero or a default, which would hold nothing (or a guess) without saying so
  // (floor 8); the terms are nullable by design so types allow it.
  it('refuses a hold while the owner has not set the reserve, by name', () => {
    for (const terms of [null, undefined, {}, { rollingReserveBps: null, holdDays: null }]) {
      const attempt = () => merchantReserveHold({ ...HOLD, terms });
      expect(attempt).toThrow(MerchantReserveUnsetError);
      expect(attempt).toThrow(expect.objectContaining({ code: MERCHANT_RESERVE_UNSET_CODE }));
    }
  });

  // Catches: half-set or impossible terms posted anyway (a percentage with no release date never releases; over 100%
  // holds more than was settled); the terms are plain numbers to the type checker.

  // Catches: an uppercase merchant id opening a second set of accounts for the same merchant, an asset or window that
  // makes two keys collide, a time that is not written the one way (a retry would carry a different body and be refused),
  // and money sent as a JSON number (floor 2).

  // Catches: a reserve freed before its hold period ends, while the losses it is there for can still arrive.

  // Catches: a partial release, whose key then blocks releasing the rest, stranding it in the hold for good.

  // Catches: a loss taken beyond what this reserve holds, which the caller must split across reserves or cover elsewhere.

  // Catches: a loss with no id to key on, an unknown kind, or no named destination posted to a guessed pot.
});
