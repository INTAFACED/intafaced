import { describe, expect, it } from 'vitest';
import { insuranceFund, merchantProceeds, railBoundary } from '../accounts.js';
import { assertValidPost } from '../client.js';
import { movesCustomerBalance } from '../custody-layer.js';
import { parseAmount as amt } from '../money.js';
import { InvalidEntryError } from '../types.js';
import {
  MERCHANT_RESERVE_NOT_DUE_CODE,
  MERCHANT_RESERVE_OVER_USE_CODE,
  MERCHANT_RESERVE_PARTIAL_RELEASE_CODE,
  MERCHANT_RESERVE_UNSET_CODE,
  MerchantReserveNotDueError,
  MerchantReserveOverUseError,
  MerchantReservePartialReleaseError,
  MerchantReserveUnsetError,
  merchantReserveAccount,
  merchantReserveHold,
  merchantReserveOf,
  merchantReserveRelease,
  merchantReserveUse,
  type MerchantReserveHoldInput,
  type MerchantReserveReleaseInput,
  type MerchantReserveUseInput,
} from './merchant-reserve.js';

const MERCHANT = '33333333-3333-4333-8333-333333333333';
const ASSET = 'USDT';
const WINDOW = '2026-12-01';
const RAIL = 'card-sandbox';
const TEST_TERMS = { rollingReserveBps: 1000, holdDays: 7 };
const SETTLED_AT = '2026-12-01T00:00:00.000Z';
const DUE_AT = '2026-12-08T00:00:00.000Z';

const HOLD: MerchantReserveHoldInput = {
  merchantId: MERCHANT,
  assetId: ASSET,
  window: WINDOW,
  settledNet: amt('100'),
  terms: TEST_TERMS,
  settledAt: SETTLED_AT,
};
const RELEASE: MerchantReserveReleaseInput = {
  merchantId: MERCHANT,
  assetId: ASSET,
  window: WINDOW,
  amount: amt('10'),
  remaining: amt('10'),
  releaseDueAt: DUE_AT,
  now: DUE_AT,
};
const USE: MerchantReserveUseInput = {
  merchantId: MERCHANT,
  assetId: ASSET,
  window: WINDOW,
  lossKind: 'chargeback',
  lossId: 'dsp-1',
  cover: { to: 'rail', rail: RAIL },
  amount: amt('4'),
  remaining: amt('10'),
};

const reserve = merchantReserveAccount(MERCHANT, ASSET, WINDOW);
const proceeds = merchantProceeds(MERCHANT, ASSET);
const show = (v: unknown) => JSON.stringify(v, (_, x: unknown) => (typeof x === 'bigint' ? `${x}n` : x));

describe('merchant rolling reserve: the three posts', () => {
  // Catches: a hold keyed on anything but the settlement (a second hold on a re-run settlement), a reserve pooled across
  // settlements (one release would free money still due to be held), or a release date not written down for the release
  // to read; the sum-to-zero and schema checks pass all three.
  it('holds the reserve share of a settlement out of proceeds into its own hold, keyed on that settlement, with its release date', () => {
    const post = merchantReserveHold(HOLD);
    expect(post.idempotencyKey).toBe(`pay.reserve.hold:${MERCHANT}:${WINDOW}:${ASSET}`);
    expect(post.reason).toBe('pay.reserve.held');
    expect(reserve).toEqual({
      ownerType: 'module',
      ownerId: `pay:proceeds:${MERCHANT}`,
      assetId: ASSET,
      kind: 'hold',
      purpose: `reserve:${WINDOW}`,
    });
    expect(merchantReserveAccount(MERCHANT, ASSET, '2026-12-02')).not.toEqual(reserve);
    expect(post.entries).toEqual([
      { account: proceeds, direction: 'credit', amount: amt('10') },
      { account: reserve, direction: 'debit', amount: amt('10') },
    ]);
    expect(post.meta).toMatchObject({ settledNet: '100', reserveBps: 1000, holdDays: 7, settledAt: SETTLED_AT, releaseDueAt: DUE_AT });
    expect(() => assertValidPost(post)).not.toThrow();
  });

  // Catches: a release that pays out anywhere but the merchant's proceeds, or is keyed so it can run twice; both balance.
  it('releases what the reserve still holds back to proceeds, once per settlement', () => {
    const post = merchantReserveRelease(RELEASE);
    expect(post.idempotencyKey).toBe(`pay.reserve.release:${MERCHANT}:${WINDOW}:${ASSET}`);
    expect(post.entries).toEqual([
      { account: reserve, direction: 'credit', amount: amt('10') },
      { account: proceeds, direction: 'debit', amount: amt('10') },
    ]);
    expect(() => assertValidPost(post)).not.toThrow();
  });

  // Catches: a loss key without the loss id (two disputes on one reserve collide, the second refused or booked as a
  // replay) or without the settlement (one loss drawn from two reserves books once), and a cover sent to the wrong pot.
  it('takes a loss to the rail that took it or back to the insurance fund that paid it, keyed on the loss and the settlement', () => {
    const atRail = merchantReserveUse(USE);
    expect(atRail.idempotencyKey).toBe(`pay.reserve.use:${MERCHANT}:${WINDOW}:${ASSET}:chargeback:dsp-1`);
    expect(atRail.entries).toEqual([
      { account: reserve, direction: 'credit', amount: amt('4') },
      { account: railBoundary(RAIL, ASSET), direction: 'debit', amount: amt('4') },
    ]);
    expect(atRail.meta).toMatchObject({ lossKind: 'chargeback', lossId: 'dsp-1', cover: 'rail', rail: RAIL });

    const toFund = merchantReserveUse({ ...USE, lossKind: 'refund', lossId: 'rf-9', cover: { to: 'insurance' } });
    expect(toFund.idempotencyKey).toBe(`pay.reserve.use:${MERCHANT}:${WINDOW}:${ASSET}:refund:rf-9`);
    expect(toFund.entries[1]).toEqual({ account: insuranceFund(ASSET), direction: 'debit', amount: amt('4') });
    expect(() => assertValidPost(toFund)).not.toThrow();
  });

  // Catches: a reserve account outside the merchant-money prefixes, which the ledger would post with the custodial layer
  // off, though INTAFACED holds no customer money; only movesCustomerBalance decides that and nothing else checks these accounts against it.
  it('every post moves a merchant balance, so the ledger refuses it while the custodial layer is off', () => {
    for (const post of [merchantReserveHold(HOLD), merchantReserveRelease(RELEASE), merchantReserveUse(USE)]) {
      expect(movesCustomerBalance(post.entries)).toBe(true);
    }
  });

  // Catches: the reserve rounded up, holding more than the share the owner set; mulBps rounds up unless told otherwise.
  it('rounds the reserve down, never above the share', () => {
    expect(merchantReserveOf(MERCHANT, 19n, TEST_TERMS)).toBe(1n);
    expect(merchantReserveOf(MERCHANT, amt('100'), { rollingReserveBps: 10_000, holdDays: 1 })).toBe(amt('100'));
  });
});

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
  it('refuses half-set or out-of-range terms', () => {
    for (const terms of [
      { rollingReserveBps: 1000, holdDays: null },
      { rollingReserveBps: null, holdDays: 7 },
      { rollingReserveBps: 10_001, holdDays: 7 },
      { rollingReserveBps: 2.5, holdDays: 7 },
      { rollingReserveBps: 1000, holdDays: 366 },
    ]) {
      expect(() => merchantReserveHold({ ...HOLD, terms }), show(terms)).toThrow(InvalidEntryError);
    }
    expect(() => merchantReserveHold({ ...HOLD, settledNet: 9n })).toThrow(/rounds to zero/);
  });

  // Catches: an uppercase merchant id opening a second set of accounts for the same merchant, an asset or window that
  // makes two keys collide, a time that is not written the one way (a retry would carry a different body and be refused),
  // and money sent as a JSON number (floor 2).
  it('refuses inputs that would split accounts, collide keys or break a retry', () => {
    const bad: Partial<Record<keyof MerchantReserveHoldInput, unknown>>[] = [
      { merchantId: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' },
      { assetId: 'USDT:x' },
      { window: 'a b' },
      { settledAt: '2026-12-01' },
      { settledNet: 0n },
      { settledNet: 100 },
    ];
    for (const patch of bad)
      expect(() => merchantReserveHold({ ...HOLD, ...patch } as MerchantReserveHoldInput), show(patch)).toThrow(InvalidEntryError);
  });

  // Catches: a reserve freed before its hold period ends, while the losses it is there for can still arrive.
  it('refuses a release before it is due, by name', () => {
    const attempt = () => merchantReserveRelease({ ...RELEASE, now: '2026-12-07T23:59:59.999Z' });
    expect(attempt).toThrow(MerchantReserveNotDueError);
    expect(attempt).toThrow(expect.objectContaining({ code: MERCHANT_RESERVE_NOT_DUE_CODE }));
  });

  // Catches: a partial release, whose key then blocks releasing the rest, stranding it in the hold for good.
  it('refuses a release of other than all the reserve holds, by name', () => {
    for (const amount of [amt('9'), amt('11')]) {
      const attempt = () => merchantReserveRelease({ ...RELEASE, amount });
      expect(attempt).toThrow(MerchantReservePartialReleaseError);
      expect(attempt).toThrow(expect.objectContaining({ code: MERCHANT_RESERVE_PARTIAL_RELEASE_CODE }));
    }
    expect(() => merchantReserveRelease({ ...RELEASE, amount: 0n, remaining: 0n })).toThrow(InvalidEntryError);
  });

  // Catches: a loss taken beyond what this reserve holds, which the caller must split across reserves or cover elsewhere.
  it('refuses taking more than the reserve holds, by name', () => {
    const attempt = () => merchantReserveUse({ ...USE, amount: amt('10.000000000000000001') });
    expect(attempt).toThrow(MerchantReserveOverUseError);
    expect(attempt).toThrow(expect.objectContaining({ code: MERCHANT_RESERVE_OVER_USE_CODE }));
    expect(() => merchantReserveUse({ ...USE, amount: amt('10') })).not.toThrow();
  });

  // Catches: a loss with no id to key on, an unknown kind, or no named destination posted to a guessed pot.
  it('refuses a loss with no id, an unknown kind or no cover', () => {
    const bad: Partial<Record<keyof MerchantReserveUseInput, unknown>>[] = [
      { amount: 0n },
      { lossId: 'dsp:1' },
      { lossKind: 'fine' },
      { cover: undefined },
      { cover: { to: 'merchant' } },
      { cover: { to: 'rail' } },
    ];
    for (const patch of bad)
      expect(() => merchantReserveUse({ ...USE, ...patch } as MerchantReserveUseInput), show(patch)).toThrow(InvalidEntryError);
  });
});
